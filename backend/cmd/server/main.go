package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/twelvepills-936/system_integration/backend/internal/api"
	"github.com/twelvepills-936/system_integration/backend/internal/auth"
	"github.com/twelvepills-936/system_integration/backend/internal/db"
	"github.com/twelvepills-936/system_integration/backend/internal/dispatcher"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := getEnv("PORT", "8080")
	databaseURL := getEnv("DATABASE_URL", "postgres://si_user:si_password@localhost:5432/app_db?sslmode=disable")
	emulatorURL := getEnv("EMULATOR_URL", "http://localhost:8081")
	authSecret := getEnv("AUTH_SECRET", "dev-demo-secret-change-in-prod")
	intervalMs, _ := strconv.Atoi(getEnv("DISPATCH_INTERVAL_MS", "500"))
	if intervalMs <= 0 {
		intervalMs = 500
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.ConnectAndMigrate(ctx, databaseURL)
	if err != nil {
		logger.Error("failed to connect to app database", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	authSvc := auth.NewService(pool, authSecret)
	disp := dispatcher.New(pool, emulatorURL, time.Duration(intervalMs)*time.Millisecond, logger)
	disp.RecoverStuckDispatching(ctx)
	go disp.Run(ctx)

	h := api.New(pool, authSvc, disp, emulatorURL)

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(corsMiddleware)
	r.Mount("/", h.Routes())

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           r,
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		logger.Info("backend started", "port", port, "emulator_url", emulatorURL)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server error", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	logger.Info("backend stopped")
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
