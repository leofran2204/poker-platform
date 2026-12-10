---
name: find-docs
description: >-
  Busca a documentação atual de uma biblioteca pelo Context7 (`npx ctx7@0.13.3`).
  Use só quando a versão em `Frontend-Web/package.json` ou num `Cargo.toml` for
  mais nova do que você conhece (por exemplo Motion 15 ou sqlx 0.9), ao trocar a
  versão de uma dependência, ou quando um erro mostrar que a API mudou. Não usar
  para Remotion (titular: `remotion-best-practices`) nem para o que o código
  instalado em `node_modules` ou nas fontes do Cargo já responde.
---

# Documentation Lookup

Retrieve current documentation and code examples for any library using the Context7 CLI.

Run commands with the pinned version `npx ctx7@0.13.3`, the one the owner approved.
Never use `@latest`, never install it globally and never run `ctx7 setup`, `ctx7 upgrade` or `ctx7 login`.
Telemetry is off through `CTX7_TELEMETRY_DISABLED=1` in `.claude/settings.local.json`.

```bash
npx ctx7@0.13.3 library <name> "<query>"
npx ctx7@0.13.3 docs <libraryId> "<query>"
```

## Workflow

Two-step process: resolve the library name to an ID, then query docs with that ID.

```bash
# Step 1: Resolve library ID
npx ctx7@0.13.3 library <name> "<query>"

# Step 2: Query documentation
npx ctx7@0.13.3 docs <libraryId> "<query>"
```

You MUST call `library` first to obtain a valid library ID UNLESS the user explicitly provides a library ID in the format `/org/project` or `/org/project/version`.

IMPORTANT: Do not run these commands more than 3 times per question. If you cannot find what you need after 3 attempts, use the best result you have.

## Step 1: Resolve a Library

Resolves a package/product name to a Context7-compatible library ID and returns matching libraries.

```bash
npx ctx7@0.13.3 library React "How to clean up useEffect with async operations"
npx ctx7@0.13.3 library "Next.js" "How to set up app router with a proxy"
npx ctx7@0.13.3 library Prisma "How to define one-to-many relations with cascade delete"
```

Use the official library name with proper punctuation (e.g., "Next.js" not "nextjs", "Customer.io" not "customerio", "Three.js" not "threejs"). If results look wrong, try alternate spellings such as `next.js` before changing the query.

Always pass a `query` argument — it is required and directly affects result ranking. Use the user's intent to form the query, which helps disambiguate when multiple libraries share a similar name. Do not include any sensitive or confidential information such as API keys, passwords, credentials, personal data, or proprietary code in your query.

### Result fields

Each result includes:

- **Library ID** — Context7-compatible identifier (format: `/org/project`)
- **Name** — Library or package name
- **Description** — Short summary
- **Code Snippets** — Number of available code examples
- **Source Reputation** — Authority indicator (High, Medium, Low, or Unknown)
- **Benchmark Score** — Quality indicator (100 is the highest score)
- **Versions** — Indexed versions, if any. When the user's project or query names a version, pass it with `--tag` (e.g. `--tag 15.4.3`, or `--tag ^15.4.3` as written in package.json), even when it is not listed: Context7 serves the indexed version that covers it.

### Selection process

1. Analyze the query to understand what library/package the user is looking for
2. Select the most relevant match based on:
   - Name similarity to the query (exact matches prioritized)
   - Description relevance to the query's intent
   - Documentation coverage (prioritize libraries with higher Code Snippet counts)
   - Source reputation (consider libraries with High or Medium reputation more authoritative)
   - Benchmark score (higher is better, 100 is the maximum)
3. If multiple good matches exist, acknowledge this but proceed with the most relevant one
4. If no good matches exist, clearly state this and suggest query refinements
5. For ambiguous queries, request clarification before proceeding with a best-guess match

### Versions

Always pass `--tag` with the version installed in this project (`Frontend-Web/package.json`, `API-Axum/Cargo.toml` or the root `Cargo.toml`), so the docs match the code that runs.
If the user's question names another version, use that one:

```bash
# General (latest indexed)
npx ctx7@0.13.3 docs /vercel/next.js "How to set up app router"

# Version-specific
npx ctx7@0.13.3 docs /vercel/next.js "How to set up app router" --tag 16.2.9
```

The available versions are listed in the `library` command output. Pass the exact version the user specified, even when it is not listed: Context7 serves the indexed version that covers it.

## Step 2: Query Documentation

Retrieves up-to-date documentation and code examples for the resolved library.

```bash
npx ctx7@0.13.3 docs /reactjs/react.dev "How to clean up useEffect with async operations"
npx ctx7@0.13.3 docs /vercel/next.js "How to add an authentication proxy to app router"
npx ctx7@0.13.3 docs /prisma/prisma "How to define one-to-many relations with cascade delete"
```

If you know the programming language the user writes in, add `--language` so code examples in that language rank first:

```bash
npx ctx7@0.13.3 docs /websites/twilio "How to send an SMS" --language Ruby
```

### Writing good queries

The query directly affects the quality of results. Be specific and include relevant details, but keep each query to one topic — if the question spans multiple distinct concepts, run a separate `docs` command per concept instead of combining them, unless the question is about how the concepts interact. Do not include any sensitive or confidential information such as API keys, passwords, credentials, personal data, or proprietary code in your query.

| Quality         | Example                                                    |
| --------------- | ---------------------------------------------------------- |
| Good            | `"How to set up authentication with JWT in Express.js"`    |
| Good            | `"React useEffect cleanup function with async operations"` |
| Bad (too vague) | `"auth"`                                                   |
| Bad (too vague) | `"hooks"`                                                  |
| Bad (too broad) | `"routing and auth and caching in Next.js"`                |

Describe what to look up in the library's documentation, rather than the task to complete — vague one-word queries return generic results, and multi-topic queries dilute ranking and return shallow results for each topic.

The output contains two types of content: **code snippets** (titled, with language-tagged blocks) and **info snippets** (prose explanations with breadcrumb context).

## Authentication

Works without authentication, and this project uses it that way.
Creating an account, an API key or logging in needs the owner's explicit approval.

## Error Handling

If a command fails with a quota error ("Monthly quota reached" or "quota exceeded"):

1. Inform the user their Context7 quota is exhausted
2. Read the installed code (`node_modules` or the Cargo sources) or the official docs on the web instead
3. Clearly note when the answer comes from training knowledge and may be outdated

Do not silently fall back to training data — always tell the user why Context7 was not used.

## Common Mistakes

- Library IDs require a `/` prefix — `/reactjs/react.dev` not `reactjs/react.dev`
- Always run `npx ctx7@0.13.3 library` first — `npx ctx7@0.13.3 docs react "hooks"` will fail without a valid ID
- Use descriptive queries, not single words — `"React useEffect cleanup function"` not `"hooks"`
- One topic per query — split `"routing and auth and caching"` into a separate `docs` command per concept, unless the question is about how they interact
- Do not include sensitive information (API keys, passwords, credentials) in queries
