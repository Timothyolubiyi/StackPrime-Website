// The StackPrime agent. One program serves both products: the product name is set when it is built
// (see scripts/build.ps1), so "spfast-agent" and "spvas-agent" are the same code with different names.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/ipc"
	"stackprime/agent/internal/runner"
	"stackprime/agent/internal/store"
	"stackprime/agent/internal/svc"
)

// Set at build time with -ldflags "-X main.version=1.0.0 ..."
var (
	version      = "0.0.0-dev"
	productName  = "spfast"    // short name used for the program, service and data folder
	productSlug  = "sp-fast"   // the product's slug on the platform
	linuxPackage = "linux-tar" // "linux-deb" or "linux-rpm" when built as that package kind
)

func agentName() string { return productName + "-agent" }
func userAgent() string {
	return fmt.Sprintf("%s/%s (%s; %s)", agentName(), version, runtime.GOOS, runtime.GOARCH)
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "enrol", "enroll":
		err = cmdEnrol(os.Args[2:])
	case "run":
		err = cmdRun()
		// Not enrolled, or removed in the web app: a deliberate stop, so exit cleanly and do not trigger a restart loop.
		if errors.Is(err, store.ErrNotEnrolled) || errors.Is(err, api.ErrRevoked) {
			fmt.Fprintln(os.Stderr, "Stopped:", err)
			err = nil
		}
	case "status":
		err = cmdStatus()
	case "probe-configure":
		err = cmdProbeConfigure(os.Args[2:])
	case "probe-run":
		err = cmdProbeRun(os.Args[2:])
	case "probe-install-service":
		err = cmdProbeInstall(os.Args[2:])
	case "probe-uninstall-service":
		err = cmdProbeUninstall(os.Args[2:])
	case "install-service":
		err = cmdInstall()
	case "uninstall-service":
		err = svc.Uninstall(agentName())
	case "version", "--version", "-v":
		fmt.Println(agentName(), version)
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

func usage() {
	n := agentName()
	fmt.Printf(`%s %s

Usage:
  %s enrol --server <url> --token <token>
  %s install-service
  %s status
  %s run
  %s uninstall-service
  %s version

SP Fast Enterprise probe commands:
  %s probe-configure --kind regional|private --server <url>
  %s probe-run --kind regional|private
  %s probe-install-service --kind regional|private
  %s probe-uninstall-service --kind regional|private

Probe configuration reads credentials from standard input.
Probe commands are available only in the SP Fast Enterprise build.

Enrolling and installing services require administrator privileges.
`, n, version, n, n, n, n, n, n, n, n, n, n)
} // platformSlugs turns this computer's system and processor into the names the platform uses.
func platformSlugs() (platform, arch string, err error) {
	switch runtime.GOOS {
	case "windows":
		platform = "windows"
	case "darwin":
		platform = "macos"
	case "linux":
		platform = linuxPackage
	default:
		return "", "", fmt.Errorf("this operating system (%s) is not supported", runtime.GOOS)
	}
	switch runtime.GOARCH {
	case "amd64":
		arch = "x64"
	case "arm64":
		arch = "arm64"
	default:
		return "", "", fmt.Errorf("this processor (%s) is not supported", runtime.GOARCH)
	}
	return platform, arch, nil
}

// validateServer insists on https, except for a platform running on this same computer while testing.
func validateServer(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return "", errors.New("--server should look like https://app.stackprimeconsulting.com.ng")
	}
	host := u.Hostname()
	local := host == "localhost" || host == "127.0.0.1" || host == "::1"
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return "", errors.New("--server must start with https:// (the agent will not send its credentials over an unencrypted connection)")
	}
	return u.Scheme + "://" + u.Host, nil
}

func cmdEnrol(args []string) error {
	fs := flag.NewFlagSet("enrol", flag.ContinueOnError)
	server := fs.String("server", "", "address of the platform, for example https://app.stackprimeconsulting.com.ng")
	token := fs.String("token", "", "one-time enrolment code from the Devices page")
	hostname := fs.String("hostname", "", "name to show for this computer (default: the computer's own name)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *server == "" || *token == "" {
		return errors.New("both --server and --token are required")
	}
	base, err := validateServer(*server)
	if err != nil {
		return err
	}
	host := *hostname
	if host == "" {
		if host, err = os.Hostname(); err != nil || host == "" {
			return errors.New("could not read this computer's name; pass --hostname")
		}
	}
	platform, arch, err := platformSlugs()
	if err != nil {
		return err
	}
	dir := store.Dir(productName)
	if _, err := store.Load(dir); err == nil {
		return fmt.Errorf("this computer is already enrolled. To enrol it again, remove it under Devices in the web app, run `%s uninstall-service`, and delete %s", agentName(), dir)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	resp, err := api.New(base, userAgent()).Enrol(ctx, api.EnrolRequest{Token: strings.TrimSpace(*token), Hostname: host, Platform: platform, Arch: arch, AgentVersion: version})
	if err != nil {
		return err
	}
	rec := store.Record{Server: base, DeviceID: resp.DeviceID, Credential: resp.Credential, Product: productSlug, EnrolledAt: time.Now().UTC()}
	if err := store.Save(dir, rec); err != nil {
		return fmt.Errorf("the platform accepted this computer, but its credential could not be saved here (%w). Run as administrator/root, remove the device under Devices in the web app, and enrol again with a new code", err)
	}
	fmt.Printf("Enrolled as %q (device %s).\nNext, keep it running in the background:\n  %s install-service\n", host, resp.DeviceID, agentName())
	return nil
}

func cmdInstall() error {
	if _, err := store.Load(store.Dir(productName)); err != nil {
		return err // not enrolled: the service would have nothing to do
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return err
	}
	if err := svc.Install(agentName(), "StackPrime "+productName+" agent", exe, "run"); err != nil {
		return err
	}
	fmt.Printf("Installed and started the %q service. It will start by itself whenever this computer starts.\n", agentName())
	return nil
}

func cmdStatus() error {
	rec, err := store.Load(store.Dir(productName))
	if err != nil {
		return err
	}
	fmt.Printf("Agent:    %s %s\nPlatform: %s\nDevice:   %s\nEnrolled: %s\n", agentName(), version, rec.Server, rec.DeviceID, rec.EnrolledAt.Local().Format(time.RFC1123))

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	host, _ := os.Hostname()
	resp, err := api.New(rec.Server, userAgent()).Heartbeat(ctx, rec.Credential, api.HeartbeatRequest{AgentVersion: version, Hostname: host})
	if err != nil {
		return fmt.Errorf("could not check in: %w", err)
	}
	fmt.Printf("Platform says: %s\n", resp.Status)
	if resp.UpdateRequired {
		fmt.Println("An update is REQUIRED: this version is too old to run.")
	} else if resp.UpdateAvailable && resp.LatestVersion != nil {
		fmt.Printf("A newer version (%s) is available from the Downloads page.\n", *resp.LatestVersion)
	}
	return nil
}

func cmdRun() error {
	dir := store.Dir(productName)
	rec, err := store.Load(dir)
	if err != nil {
		return err
	}

	out := io.Writer(os.Stderr)
	if svc.IsService() {
		if f, ferr := openLog(dir); ferr == nil {
			defer f.Close()
			out = f
		}
	}

	log := slog.New(slog.NewTextHandler(out, nil))
	host, _ := os.Hostname()

	status := ipc.NewStore(ipc.Snapshot{
		Product:        productSlug,
		DeviceID:       rec.DeviceID,
		Version:        version,
		Server:         rec.Server,
		Enrolled:       true,
		Connection:     "checking",
		PlatformStatus: "unknown",
	})

	rn := &runner.Runner{
		Client:             api.New(rec.Server, userAgent()),
		Record:             rec,
		Dir:                dir,
		Version:            version,
		Hostname:           host,
		AssessmentEnabled:  rec.Product == "sp-vas",
		AssessmentExecutor: runner.NewSafeDiscoveryExecutor(),
		MonitoringEnabled:  rec.Product == "sp-fast",
		MonitoringExecutor: runner.NewNetworkMonitoringExecutor(),
		Log:                log,
		OnHeartbeat: func(resp *api.HeartbeatResponse, heartbeatErr error, checkedAt time.Time) {
			snapshot := status.Get()
			snapshot.LastCheck = checkedAt.Format(time.RFC3339)

			if heartbeatErr != nil {
				snapshot.Connection = "offline"
				snapshot.LastError = heartbeatErr.Error()

				if errors.Is(heartbeatErr, api.ErrRevoked) {
					snapshot.Enrolled = false
					snapshot.Connection = "revoked"
					snapshot.PlatformStatus = "revoked"
				}
			} else if resp != nil {
				snapshot.Connection = "online"
				snapshot.LastHeartbeat = checkedAt.Format(time.RFC3339)
				snapshot.LastError = ""
				snapshot.Reason = resp.Reason
				snapshot.PlatformStatus = resp.Status
				snapshot.UpdateAvailable = resp.UpdateAvailable
				snapshot.UpdateRequired = resp.UpdateRequired

				if resp.LatestVersion != nil {
					snapshot.LatestVersion = *resp.LatestVersion
				}
				if resp.MinSupportedVersion != nil {
					snapshot.MinSupportedVersion = *resp.MinSupportedVersion
				}
			}

			status.Set(snapshot)
		},
		// Probes: SP Fast and SP VAS register their checks here once their scope is decided.
	}

	log.Info("agent starting", "version", version, "device", rec.DeviceID, "server", rec.Server)

	run := func(ctx context.Context) error {
		go func() {
			if err := ipc.Serve(ctx, status, rec.Product); err != nil {
				log.Error("status IPC server stopped", "error", err)
			}
		}()

		if err := rn.Run(ctx); !errors.Is(err, api.ErrRevoked) {
			return err
		}
		return nil
	}

	if isService, err := svc.RunAsService(agentName(), run); isService {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return run(ctx)
}

// openLog keeps one log file, moved aside when it passes 5 MB.
func openLog(dir string) (*os.File, error) {
	p := filepath.Join(dir, "agent.log")
	if st, err := os.Stat(p); err == nil && st.Size() > 5<<20 {
		_ = os.Rename(p, p+".old")
	}
	return os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
}
