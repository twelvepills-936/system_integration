package db

import (
	"context"
	_ "embed"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

//go:embed migrations/001_init.sql
var initMigration string

func ConnectAndMigrate(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse db config: %w", err)
	}
	cfg.MaxConns = 40
	cfg.MinConns = 4
	cfg.MaxConnLifetime = 30 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}

	for i := 0; i < 15; i++ {
		if err = pool.Ping(ctx); err == nil {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping db: %w", err)
	}

	if _, err := pool.Exec(ctx, initMigration); err != nil {
		pool.Close()
		return nil, fmt.Errorf("run migration: %w", err)
	}

	if err := SeedDemoUsers(ctx, pool); err != nil {
		pool.Close()
		return nil, fmt.Errorf("seed demo users: %w", err)
	}

	return pool, nil
}

func SeedDemoUsers(ctx context.Context, pool *pgxpool.Pool) error {
	hash, err := bcrypt.GenerateFromPassword([]byte("demo123"), bcrypt.MinCost)
	if err != nil {
		return err
	}
	demoUsers := []struct {
		id          uuid.UUID
		username    string
		displayName string
		role        string
	}{
		{uuid.MustParse("11111111-1111-1111-1111-111111111111"), "initiator1", "Алексей (Инициатор 1)", "INITIATOR"},
		{uuid.MustParse("22222222-2222-2222-2222-222222222222"), "initiator2", "Мария (Инициатор 2)", "INITIATOR"},
		{uuid.MustParse("33333333-3333-3333-3333-333333333333"), "operator1", "Дмитрий (Оператор)", "OPERATOR"},
		{uuid.MustParse("44444444-4444-4444-4444-444444444444"), "manager1", "Елена (Руководитель)", "MANAGER"},
	}

	for _, u := range demoUsers {
		_, err := pool.Exec(ctx, `
			INSERT INTO users (id, username, display_name, role, password_hash)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (username) DO NOTHING
		`, u.id, u.username, u.displayName, u.role, string(hash))
		if err != nil {
			return err
		}
	}
	return nil
}
