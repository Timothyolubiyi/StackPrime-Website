package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/runner"
	"stackprime/agent/internal/store"
	"stackprime/agent/internal/svc"
)

func parseProbeKind(value string) (store.ProbeKind, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "regional":
		return store.RegionalProbe, nil
	case "private":
		return store.PrivateProbe, nil
	default:
		return "", errors.New("Probe kind must be regional or private")
	}
}

func probeDir(kind store.ProbeKind) string {
	return store.Dir(productName + "-" + strings.ToLower(string(kind)) + "-probe")
}

func probeServiceName(kind store.ProbeKind) string {
	return productName + "-" + strings.ToLower(string(kind)) + "-probe"
}

func requireFastProduct() error {
	if productSlug != "sp-fast" {
		return errors.New("Probe services are available only in the SP Fast Agent build")
	}
	return nil
}

func cmdProbeConfigure(args []string) error {
	if err := requireFastProduct(); err != nil {
		return err
	}

	fs := flag.NewFlagSet("probe-configure", flag.ContinueOnError)
	kindValue := fs.String("kind", "", "regional or private")
	server := fs.String("server", "", "SP Fast SaaS server URL")
	if err := fs.Parse(args); err != nil {
		return err
	}

	kind, err := parseProbeKind(*kindValue)
	if err != nil {
		return err
	}

	base, err := validateServer(*server)
	if err != nil {
		return err
	}

	dir := probeDir(kind)
	if _, err := store.LoadProbe(dir); err == nil {
		return errors.New("this Probe is already configured; remove its service and credential before reconfiguring")
	} else if !errors.Is(err, store.ErrProbeNotConfigured) {
		return err
	}

	fmt.Fprintln(os.Stderr, "Reading Probe credential from standard input...")
	data, err := io.ReadAll(io.LimitReader(os.Stdin, 4097))
	if err != nil {
		return fmt.Errorf("read Probe credential: %w", err)
	}

	credential := strings.TrimSpace(string(data))
	if len(credential) > 4096 {
		return errors.New("Probe credential input is too long")
	}

	record := store.ProbeRecord{
		Server:       base,
		Kind:         kind,
		Credential:   credential,
		ConfiguredAt: time.Now().UTC(),
	}

	if err := record.Validate(); err != nil {
		return err
	}

	if _, err := api.NewProbeClient(base, userAgent()); err != nil {
		return err
	}

	if err := store.SaveProbe(dir, record); err != nil {
		return err
	}

	fmt.Printf("%s Probe credential saved securely.\n", kind)
	fmt.Printf("Next: install its service using %s probe-install-service --kind %s\n",
		agentName(), strings.ToLower(string(kind)))
	return nil
}

func cmdProbeRun(args []string) error {
	if err := requireFastProduct(); err != nil {
		return err
	}

	fs := flag.NewFlagSet("probe-run", flag.ContinueOnError)
	kindValue := fs.String("kind", "", "regional or private")
	if err := fs.Parse(args); err != nil {
		return err
	}

	kind, err := parseProbeKind(*kindValue)
	if err != nil {
		return err
	}

	record, err := store.LoadProbe(probeDir(kind))
	if err != nil {
		return err
	}

	if record.Kind != kind {
		return errors.New("configured Probe identity does not match the requested service")
	}

	client, err := api.NewProbeClient(record.Server, userAgent())
	if err != nil {
		return err
	}

	worker, err := runner.NewProbeWorker(
		client,
		record,
		runner.NewNetworkMonitoringExecutor(),
	)
	if err != nil {
		return err
	}

	serviceName := probeServiceName(kind)
	run := func(ctx context.Context) error {
		err := worker.Run(ctx)
		if errors.Is(err, context.Canceled) {
			return nil
		}
		return err
	}

	if isService, err := svc.RunAsService(serviceName, run); isService {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return run(ctx)
}

func cmdProbeInstall(args []string) error {
	if err := requireFastProduct(); err != nil {
		return err
	}

	fs := flag.NewFlagSet("probe-install-service", flag.ContinueOnError)
	kindValue := fs.String("kind", "", "regional or private")
	if err := fs.Parse(args); err != nil {
		return err
	}

	kind, err := parseProbeKind(*kindValue)
	if err != nil {
		return err
	}

	if _, err := store.LoadProbe(probeDir(kind)); err != nil {
		return err
	}

	exe, err := os.Executable()
	if err != nil {
		return err
	}

	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return err
	}

	name := probeServiceName(kind)
	if err := svc.Install(
		name,
		"StackPrime SP Fast "+strings.ToLower(string(kind))+" Probe",
		exe,
		"probe-run",
		"--kind",
		strings.ToLower(string(kind)),
	); err != nil {
		return err
	}

	fmt.Printf("Installed and started %s.\n", name)
	return nil
}

func cmdProbeUninstall(args []string) error {
	if err := requireFastProduct(); err != nil {
		return err
	}

	fs := flag.NewFlagSet("probe-uninstall-service", flag.ContinueOnError)
	kindValue := fs.String("kind", "", "regional or private")
	if err := fs.Parse(args); err != nil {
		return err
	}

	kind, err := parseProbeKind(*kindValue)
	if err != nil {
		return err
	}

	if err := svc.Uninstall(probeServiceName(kind)); err != nil {
		return err
	}

	fmt.Printf("Removed %s service. Its credential file has been retained.\n",
		probeServiceName(kind))
	return nil
}
