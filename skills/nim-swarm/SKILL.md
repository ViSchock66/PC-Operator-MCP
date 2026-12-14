---
name: nim-swarm
description: Map-Reduce con subagentes NVIDIA NIM en paralelo vía PC-Operator-MCP. Úsalo para procesar >= 3 archivos, bloques, ofertas o URLs independientes ahorrando cuota del modelo principal.
---

# NVIDIA NIM Swarm (`nim-swarm`)

## Reglas duras
- **Map-Reduce plano:** el modelo principal orquesta y sintetiza; nunca delegues coordinación a un subagente NIM.
- **Descubrimiento:** llama `subagent_list_providers()` antes de lanzar. Cuota NIM: `c=6` req simultáneas por API key + modelo, cooldown `5 s`. Deja `provider` vacío para reparto round-robin automático.
- **Anti-bucle:** cada worker recibe **1 solo objetivo acotado** (1 archivo/rango `startLine..endLine`, 1 URL o 1 bloque de texto). Nunca pidas auditar 4–5 archivos abiertos a la vez.
- **Toolset mínimo:** `readonly` para lectura/auditoría; `code` solo si edita; `code_with_operator` solo para navegador.
- **Sync vs Async:** `async: false` para lotes acotados rápidos (< 30 s); `async: true` para navegador (`code_with_operator`) o corridas pesadas (> 45 s) y consulta con `task_get`.

## Modelos validados

| Rol | Modelo | Uso | Params |
| :--- | :--- | :--- | :--- |
| **Obrero rápido** | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Extracción de archivos/bloques, filtrado, Playwright paralelo | `disableThinking: true`, `temperature: 0.1`, `maxSteps: 8–10` |
| **Especialista** | `nvidia/nemotron-3-ultra-550b-a55b` | Redacción fina, criterio difícil, evaluación anti-alucinación | `disableThinking: true`, `temperature: 0.1`, `maxSteps: 8–10` |
| **Clasificador sin tools** | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Solo texto→texto ya recortado (< 1 s). **NO usar con tools.** | `disableThinking: true`, `temperature: 0.1` |

**Evitar en loops con tools:** `mistralai/mistral-large-4-1t-a52b` (bucles), `poolside/laguna-xs-2.1`, `thinkingmachines/inkling-2-small`, `minimaxai/minimax-m3.1-flash` (`429` tras 5–6 req), `z-ai/glm-5.3-flash` (timeout).

## Contrato del prompt por worker
Incluye siempre: (1) ruta/rango o URL exacta, (2) formato de salida compacto (ej. máx. 5 bullets con `archivo:línea`), y (3) *"Basado SOLO en el texto leído; no inventes datos; si algo no aparece, dilo."*