# Fase 2 — sincronizar o acervo entre aparelhos

1. **O que sincroniza:** lista de livros (título, autor, nº de páginas, capítulos/faixas), posição de leitura, notas e marcações (com nota). **O arquivo PDF fica por aparelho** nesta entrega: a estante mostra o livro vindo de outro aparelho com o aviso “PDF só em outro aparelho” e um botão para anexar o mesmo PDF.
2. **Modelo:** tudo vira *registro* `{tipo, id, campos}`; cada campo guarda `{valor, t, d}` (t = relógio que nunca anda para trás, d = id do aparelho). Posição é um campo só (`pagina`+`deslocamento` juntos), para não misturar páginas de aparelhos diferentes.
3. **Conflito:** última escrita **por campo** (maior `t`; empate decide o `d`). A união é comutativa e idempotente: a ordem em que os aparelhos sincronizam não muda o resultado. Apagar = *marca de remoção* (campo `apagado`), que também propaga.
4. **Local primeiro:** o app continua funcionando offline (IndexedDB). Cada mudança local sobe o `t` dos campos alterados e marca o registro como pendente; sincronizar envia os pendentes e recebe o que mudou desde o último cursor.
5. **Servidor:** Node pequeno (`servidor/`) + Postgres 16 em Docker, **sem porta do Postgres publicada**; uma rota `POST /sync` e `GET /saude`. Conta única: token longo em `servidor/.env` (fora do git); sem token válido, 401. CORS só para as origens listadas.
6. **Banco local v5:** acrescenta as lojas `sync` e `config`; marcações, notas e livros existentes são preservados e entram na fila de envio (migração testada).
7. **Fora de casa:** o site no GitHub Pages é HTTPS e o navegador bloqueia chamar `http://` de outro aparelho. Precisa de uma URL **HTTPS** para o servidor desta máquina: túnel gratuito (Tailscale Funnel ou Cloudflare Tunnel) ou VPS (pago). Depende do Felipe: criar a conta gratuita e autorizar o túnel (não dá para fazer por ele). Na mesma rede Wi-Fi, funciona sem túnel.
8. **Fora desta fase:** sincronizar o PDF em si (exige armazenar arquivos no servidor), várias contas, edição simultânea em tempo real, apagar livro.
9. **Provas:** testes do núcleo (duas posições divergentes, campos independentes, remoção), do cliente (dois bancos + servidor em memória), da migração v4→v5 e do servidor HTTP (401, CORS, validação); e `npm run prova:sync`, que sobe um Postgres **descartável** em Docker e faz dois perfis de navegador trocarem progresso, marcação e nota.
10. **Limites conhecidos:** o relógio de cada aparelho decide “quem foi por último”; relógio muito errado pode fazer uma edição antiga vencer (o app avança o próprio relógio ao receber dados mais novos, o que limita o estrago).

## Revisão (02/12, pedido do Felipe): GitHub privado em vez de servidor próprio
- Caminho padrão: repositório privado `<conta>/estante-biblioteca` (`livros/<id>/livro.pdf`, `meta.json`, `estado/<perfil>.json`), acessado com um token fine-grained colado uma vez por aparelho.
- O mesmo núcleo de merge por campo (`src/core/sync.ts`); o "servidor" agora é um arquivo no GitHub com escrita otimista (sha) e novo envio em caso de conflito.
- O servidor Postgres continua no código, desligado por padrão (Avançado).
- PDF nunca vai ao repositório público; acima de 90 MB não sobe; repositório público é recusado.
