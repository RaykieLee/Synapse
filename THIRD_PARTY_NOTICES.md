# Third-Party Notices and Licenses

Synapse incorporates and adapts modular backend architecture, edition assembly, and multi-tenant platform capabilities from open-source software under permissive licenses. All original copyright and license notices are preserved below. Additional module source records are maintained in `docs/source-provenance.md`.

---

## Fast-Vben-Admin

- **Source**: https://github.com/LoD-Dawn/Fast-Vben-Admin
- **License**: MIT License
- **Usage in Synapse**: Modular monolith backend architecture (`apps/api`), Edition YAML + Build Manifest pipeline (`editions/`, `scripts/`), Platform core & infra capabilities (RBAC, multi-tenant RLS/UoW, audit, files, messaging, etc.), and the `items` reference business module, adapted for Synapse with a first-class `Workspace` aggregate root and React/TanStack Router frontend integration.

```text
MIT License

Copyright (c) 2026 Fast Vben Admin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Upstream Inspirations Referenced by Fast-Vben-Admin

- **Full Stack FastAPI Template** (https://github.com/fastapi/full-stack-fastapi-template) — MIT License
- **Vue Vben Admin** (https://github.com/vbenjs/vue-vben-admin) — MIT License (`Copyright (c) 2024-present, Vben`)
- **Shadcn Admin** (Synapse React frontend template foundation) — MIT License

---

## AgentScope & AgentScope Web UI Demo

- **Source**: https://github.com/agentscope-ai/agentscope (`@agentscope-ai/agentscope@0.0.9`, local demo snapshot `agentscope-web-ui@1.0.0`)
- **License**: Apache License, Version 2.0 (`Copyright 2026 Alibaba`)
- **Usage in Synapse**: Adapted chat presentation primitives (`MessageBubble`, `TextInput`, `Empty`, `tool-renderers`, formatting utilities, and `Kbd`/`Empty` UI components) in `apps/web/src/modules/agentscope/chat/` and `apps/web/src/components/ui/`, modified to integrate Synapse's multi-tenant workspace permissions, SSE stream reducer, tool approvals, knowledge references, and media controls.
- **Additional Frontend Markdown Dependencies**: `react-markdown` (MIT License) and `remark-gfm` (MIT License).
