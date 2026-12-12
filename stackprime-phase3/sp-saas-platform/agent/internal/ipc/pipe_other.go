//go:build !windows

package ipc

import "context"

func Serve(ctx context.Context, _ *Store, _ string) error {
	<-ctx.Done()
	return nil
}
