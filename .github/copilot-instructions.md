# OMS Copilot instructions

- Preserve independently deployable backend services; `app/packages` contains libraries only.
- Use npm workspaces and the single root `package-lock.json`; do not add yarn, pnpm, Husky, Nx, Lerna, or Terraform.
- Read `CLAUDE.md`, `PROGRESS.md`, `TASKS.md`, then `.claude/skills/*/SKILL.md` before work.
- Read service environment only in `src/config/config.ts`; inter-service calls use typed clients in `src/clients` and forward Authorization plus x-request-id.
- Keep domain logic/entities out of this scaffold; never commit secrets. Use `.env.example` placeholders only.
- Generated `.github/workflows/<service>.yml` files come from `infra/scripts/render-workflows.py`; edit the generator and regenerate.
- Ask before adding tools or changing the approved architecture. In doubt, stop and ask.
