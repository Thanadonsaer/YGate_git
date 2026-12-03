//go:build mips || mipsle

package store

// The RUT906/MIPS build has no SQLite driver, so the file store is its Store.
type Store = FileStore

func Open(path string) (*Store, error)           { return openFileStore(path) }
func OpenNormalized(path string) (*Store, error) { return openFileStore(path) }
