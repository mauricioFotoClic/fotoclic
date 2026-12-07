# Regras do Projeto - FotoClic

## 📌 Gateway de Pagamento
- O gateway de pagamento ativo e principal é a **Appmax** (API v4, split de pagamentos e checkout transparente). O Abacate Pay foi descontinuado do projeto.

## 🛡️ Roadmap Registrado — Central de Saúde, Chaves & Serviços Externos (Admin)
- **Objetivo:** Criar uma aba/tela no Painel Admin para monitorar proativamente todas as chaves/credenciais e serviços externos pagos do FotoClic (evitando falhas silenciosas durante eventos ao vivo).
- **Serviços a monitorar (health check em tempo real + alerta preventivo no Telegram/Admin):**
  1. **AWS S3 (`fotoclic-media-storage`)**: validação de `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`, teste de permissão de escrita/leitura e uso de armazenamento.
  2. **AWS Rekognition (`fotoclic-faces`)**: validação de autenticação, coleção ativa e contagem de faces/cotas.
  3. **Supabase (DB, Auth e Storage `photos-original` / `photos-preview`)**: status de conexão, políticas RLS críticas e consumo de espaço/banda.
  4. **Locaweb SMTP (`api.smtplw.com.br`)**: validade do `LOCAWEB_SMTP_TOKEN`, taxa de entrega/bounces recentes e saldo/cota de envios.
  5. **Appmax (API v4)**: validade das credenciais (`APPMAX_CLIENT_ID` / `APPMAX_CLIENT_SECRET`), ambiente (`production`/`sandbox`) e status de webhooks/split.
  6. **Cloudflare Stream**: validade do token e disponibilidade de upload de vídeos.
  7. **Telegram Bot / Sentinel AI e Gemini API**: status do webhook e validade das chaves.
- **Lembrete de infraestrutura:** respeitar o limite de 12 Serverless Functions na Vercel consolidando o endpoint de health check em uma rota existente (ex.: `api/sentinel.js`) sem criar nova função avulsa em `/api`.
- **Regra de lembrete proativo (até ser implementado):** lembrar o usuário periodicamente (ao iniciar novas sessões de melhoria ou ao concluir ajustes de infraestrutura/serviços externos) sobre construir esta Central de Saúde & Chaves no Painel Admin, até que ela esteja implementada e marcada como concluída aqui.
