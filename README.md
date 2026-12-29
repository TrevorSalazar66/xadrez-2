# Xadrez 2 — Cubo Espacial 3D

Jogo de xadrez espacial tridimensional em um **Cubo Espacial 3D completo (14×14×14)** para **2 a 6 jogadores simultâneos** (Individual ou em Grupo **2×2** e **3×3**), hospedado 100% gratuitamente na Cloudflare (**Workers + Static Assets + D1**).

- **Jogue online:** https://cubo-xadrez-3d.trevorrot.workers.dev

## Recursos
- **Tabuleiro Cubo Espacial 3D (14×14×14):** cubo completo de 2.744 casas com posições iniciais centralizadas nas 6 faces, visualização interativa em **Three.js**, filtro de Camada `Y` e interface adaptada para mobile Android e desktop.
- **Regras de Xadrez adaptadas ao 3D:** movimento completo nos 3 eixos, diagonais de plano e espaciais, saltos em L 3D, peão com avanço duplo, recuo de 1 casa vazia, captura nas diagonais à frente e promoção na parede oposta.
- **Modos de Jogo:** Individual (2 a 6 jogadores) e Equipes (**2×2** e **3×3**).
- **Inspeção de Alcance (Range):** toque em qualquer peça (aliada ou inimiga), mesmo fora do turno, para visualizar seu alcance no cubo 3D.
- **Confirmação de Jogada com Preview de Ataque:** pré-visualização da peça na nova posição destacando todas as casas atacadas/ameaçadas antes de **Confirmar Jogada** / **Desfazer** (1 jogada por turno).
- **Cronômetro & Anti-Abandono:** tempo máximo configurável + exclusão automática se um jogador exceder X% do tempo em um único turno.
- **Empate, Espectadores & Chat Temporário:** botão de acordo de empate, modo espectador com chat aberto (alfanuméricos e emojis) deletado automaticamente ao fim da partida.
- **Replay & Ranking ELO:** navegação por jogadas passadas e retorno ao tempo atual; pontuação ELO clássica do xadrez (inicial 1200, `K=32`), busca rápida por **Key de 6 dígitos**, **Procurar Partida (ELO)** e limite global de **12 partidas simultâneas**.

## Desenvolvimento & Deploy
```bash
pnpm install
npm run test:engine
npm run build
npx wrangler d1 migrations apply cubo-xadrez-db --remote
npx wrangler deploy
```
