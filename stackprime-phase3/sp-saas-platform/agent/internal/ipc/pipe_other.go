//go:build !windows

package ipc

import "context"

func Serve(ctx context.Context, _ *Store) error {
	<-ctx.Done()
	return nil
}
