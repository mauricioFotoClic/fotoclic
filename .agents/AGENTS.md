# Regras do Projeto - FotoClic

## 📌 Gateway de Pagamento
- O gateway de pagamento ativo e principal é a **Appmax** (API v4, split de pagamentos e checkout transparente). O Abacate Pay foi descontinuado do projeto.

## 🛡️ Central de Saúde, Chaves & Serviços Externos (Admin) — ✅ IMPLEMENTADO
- **Implementação concluída em 13/12/2026:** Aba **🔑 Chaves & Saúde** (`AdminVaultHealth.tsx`, rota `#vault-health`) consolidada em `api/sentinel.js` + `lib/secrets-manager.js`, `lib/health-checker.js` e `lib/vault-api-handler.js` (0 funções extras na Vercel).
- **Recursos ativos:** Cofre criptografado AES-256-GCM no Supabase (`service_credentials`, `service_credential_versions`, `service_credential_audit_logs`, `service_health_checks`, `service_incidents` com RLS restrita a `service_role`), CRUD completo com Dry-Run antes de salvar, Chave Primária + Reserva com Auto-Failover, Rollback em 1 clique, Dual-Sync/Auditoria Vercel, `/saude` real no Telegram, alerta passivo em tempo real nas rotas operacionais e agendamento nativo via `pg_cron` 2x ao dia (**12:00 e 18:00 horário de Brasília**).
