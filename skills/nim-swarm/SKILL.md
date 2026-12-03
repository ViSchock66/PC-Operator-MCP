---
name: nim-swarm
description: Orquestación Map-Reduce de subagentes NVIDIA NIM en paralelo vía PC-Operator-MCP. Activar cuando haya 3 o más archivos, bloques, ofertas o URLs independientes para procesar en paralelo ahorrando tiempo y cuota del modelo principal (Gemini/Claude/Antigravity).
---

# Guía de Modo Swarm — Subagentes NVIDIA NIM (`nim-swarm`)

## 1. Principio Central (Map-Reduce sin Coordinador NIM)
- **El modelo principal SIEMPRE es el orquestador** (nunca lances un subagente NIM para que coordine otros subagentes).
- **Cuándo usar 1 subagente individual:** tareas puntuales de 1 archivo, 1 script o 1 pregunta concreta.
- **Cuándo activar Modo Swarm (`subagent_run_parallel`):** cuando haya **≥ 3 bloques, archivos, ofertas o páginas independientes** que se puedan procesar en paralelo.
- **Regla anti-bucle (validada empíricamente):** los modelos NIM brillan como obreros acotados (1–2 pasos), pero entran en bucle (`maxSteps`) si les pides auditar 4–5 archivos abiertos a la vez. **Divide primero, sintetiza al final.**

## 2. Descubrimiento de Proveedores Activos (Sin Exponer Secretos)
Antes de lanzar un Swarm, llama a `subagent_list_providers()` para conocer cuántos proveedores NIM están habilitados (ej. `nvidia`, `nvidia-dfc2`, `nvidia-3`, etc.).
- **Cuota real:** en NVIDIA NIM los límites son **estrictamente por API key y por modelo**, con `c=6` peticiones simultáneas limpias por key y cooldown de `5 s`.
- Reparte los workers en round-robin entre todos los proveedores NIM activos (o deja `provider` vacío para reparto automático).

## 3. Modelos Fiables y Roles Validados

| Rol | Modelo | Uso recomendado | Parámetros base |
| :--- | :--- | :--- | :--- |
| **Obrero rápido (con o sin herramientas)** | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Extracción de archivos/bloques, filtrado de ofertas, navegación Playwright en paralelo | `disableThinking: true`, `temperature: 0.1`, `maxSteps: 8–10` |
| **Especialista (criterio y redacción)** | `nvidia/nemotron-3-ultra-550b-a55b` | Redacción de postulaciones, respuestas difíciles anti-alucinación, evaluación fina de CVs/código | `disableThinking: true`, `temperature: 0.1`, `maxSteps: 8–10` |
| **Clasificador ultra-rápido (SIN herramientas)** | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Solo tareas texto→texto ya recortadas (clasificar/etiquetar/resumir en < 1 s). **NO usar en loops con herramientas.** | `disableThinking: true`, `temperature: 0.1` |

**Modelos descartados para loops agénticos:** `mistralai/mistral-large-4-1t-a52b` (lento y tiende a bucle en tools), `poolside/laguna-xs-2.1`, `thinkingmachines/inkling-2-small` y `minimaxai/minimax-m3.1-flash` (ráfaga de solo 5–6 req antes de `429`), `z-ai/glm-5.3-flash` (timeout).

## 4. Los 3 Modos de Swarm

1. **Swarm A — Homogéneo Rápido (3 a 8× `super-vl-120b`):**
   - Ideal para barridos grandes (ej. dividir un archivo de 400 líneas en 4 rangos de 100 líneas, o revisar 6 ofertas en paralelo).
2. **Swarm B — Híbrido Especializado (`nano-30b` / `super-vl-120b` + `ultra-550b`):**
   - Combina obreros rápidos de extracción con 1–2 especialistas `ultra-550b` para criterio o redacción en la misma ronda paralela.
3. **Swarm C — Frontier Paralelo (2 a 4× `ultra-550b`, 1 por key):**
   - Para 2–4 análisis profundos independientes (ej. auditar 3 ofertas complejas o redactar 3 respuestas personalizadas a la vez).

## 5. Contrato Estricto de Cada Worker (Obligatorio)
Cada tarea dentro de `subagent_run_parallel` debe cumplir estas 5 reglas:
1. **Alcance atómico:** asigna **1 solo archivo con rango explícito** (`startLine..endLine`), **1 sola URL**, o **1 bloque de texto directo**.
2. **Tope de lecturas explícito:** indica *"Llama UNA vez a `read_file(...)` y responde directo sin hacer más llamadas de herramientas"* cuando el rango sea conocido.
3. **Modo síncrono para lotes rápidos (`async: false`):** para Swarms Map-Reduce acotados (< 30 s), usa `async: false` para recibir todos los resultados en una sola respuesta sin depender de polling.
4. **Toolset mínimo necesario:** usa `toolset: "readonly"` para auditorías, lectura y análisis (nunca `code` si no va a editar archivos).
5. **Cláusula anti-alucinación:** incluye siempre *"Basado SOLO en el texto leído; no inventes fechas, IDs, requisitos ni experiencia; si un dato no aparece, dilo explícitamente."*

## 6. Paso Final (Reduce en el Modelo Principal)
- El modelo principal recibe únicamente los **micro-resúmenes estructurados** del Swarm (reduciendo drásticamente el consumo de tokens/cuota del modelo principal).
- El modelo principal hace el cruce final, resuelve conflictos, verifica cifras críticas y entrega la respuesta definitiva al usuario.
