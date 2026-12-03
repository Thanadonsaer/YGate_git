package core

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// auditRecord is the audit event a write produces. Before/After are
// marshalled to JSON; nil stays SQL NULL (a create has no before).
type auditRecord struct {
	OrganizationID pgtype.UUID
	Action         string
	TargetType     string
	TargetID       pgtype.UUID
	Before, After  any
}

// audited runs one write as one unit: begin, step, its audit event, commit.
// step does only the domain work (authorize, SQL) inside tx and returns the
// audit record; a record with no Action writes no event (nothing changed).
// Any error rolls the whole thing back, audit included.
//
// Writers that a bulk import also needs expose their step as an *Tx
// function (upsertProfileAddressTx, createDeviceModelTx), so the importer
// runs every row inside a single audited call instead of N transactions.
func (s *Service) audited(ctx context.Context, principal auth.Principal, sourceIP *netip.Addr, step func(tx pgx.Tx, q *dbgen.Queries) (auditRecord, error)) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	record, err := step(tx, q)
	if err != nil {
		return err
	}
	if record.Action != "" {
		if err = writeAudit(ctx, q, principal, sourceIP, record); err != nil {
			return err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit %s: %w", record.Action, err)
	}
	return nil
}

// writeAudit appends record inside the caller's transaction.
func writeAudit(ctx context.Context, q *dbgen.Queries, principal auth.Principal, sourceIP *netip.Addr, record auditRecord) error {
	correlationID, err := newUUID()
	if err != nil {
		return err
	}
	var before, after []byte
	if record.Before != nil {
		before, _ = json.Marshal(record.Before)
	}
	if record.After != nil {
		after, _ = json.Marshal(record.After)
	}
	if err = q.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: record.OrganizationID, ActorUserID: principal.UserID, Action: record.Action,
		TargetType: record.TargetType, TargetID: record.TargetID, BeforeData: before, AfterData: after,
		SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return fmt.Errorf("audit %s: %w", record.Action, err)
	}
	return nil
}
