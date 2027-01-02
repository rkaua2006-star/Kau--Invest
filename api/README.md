# Kauã Invest — API (Cloudflare Workers + D1)

Esta pasta contém o backend preparado para receber lançamentos do Xará e sincronizar o app. O frontend atual continua no GitHub Pages.

## Estado desta entrega

- API Worker e schema D1 incluídos.
- Rotas de saúde, login do app, leitura de estado, sincronização não destrutiva, lançamentos do Xará e resumo mensal.
- Autenticação separada: senha do app gera token de sessão; Xará usa `X-API-Key`.
- Chave idempotente impede repetir o mesmo pedido.
- **Ainda não publicado:** falta criar o Worker/D1 na conta Cloudflare e cadastrar os segredos. Nenhuma chave está no GitHub.
- **Frontend ainda usa localStorage:** a sincronização visual do app e a migração só devem ser ativadas depois do backend estar publicado e testado.

## Variáveis secretas (nunca commitar)

Configure no Cloudflare Worker:
- `APP_PASSWORD`: senha forte que o usuário digitará no login do Kauã Invest.
- `SESSION_SECRET`: segredo aleatório longo para assinar sessões.
- `XARA_API_KEY`: chave exclusiva entregue ao conector Xará.

## Rotas

- `GET /health` — verificação pública.
- `POST /v1/auth/session` — recebe `{"password":"..."}`, retorna token de sessão de 7 dias.
- `GET /v1/state` — exige token do app ou `X-API-Key` do Xará; retorna `entries`, `bills`, `pots`.
- `POST /v1/sync` — exige token do app; faz upsert por ID sem apagar dados remotos.
- `POST /v1/transactions` — aceita token do app ou `X-API-Key` do Xará. Campos: `desc`, `value` (positivo entrada, negativo saída), `date` opcional, `cat` opcional, `method` opcional, `id` opcional. Use `Idempotency-Key` para repetição segura.
- `GET /v1/summary` — exige token do app ou `X-API-Key` do Xará; resumo do mês atual.

## Segurança / migração

1. Criar banco D1 e aplicar `migrations/0001_initial.sql`.
2. Configurar os três segredos como secrets no Worker.
3. Publicar Worker e testar `/health` e autenticação.
4. Integrar o frontend com login e sincronização incremental.
5. Fazer backup JSON pelo app e conferir quantidades/totais antes de importar.
6. Só então fornecer a URL e a API key ao Xará pelo campo seguro dele.

O endpoint de sincronização nunca apaga registros existentes. A migração inicial não deve rodar automaticamente sem backup e conferência.
