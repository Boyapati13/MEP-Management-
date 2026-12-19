#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

clone_or_update() {
    local url="$1"
    local destination="$2"

    if [[ -e "$destination" && ! -d "$destination/.git" ]]; then
        printf 'Refusing to overwrite non-Git path: %s\n' "$destination" >&2
        return 1
    fi

    if [[ ! -d "$destination/.git" ]]; then
        git clone --branch 18.0 --depth 1 "$url" "$destination"
        return
    fi

    local origin branch
    origin="$(git -C "$destination" remote get-url origin)"
    branch="$(git -C "$destination" branch --show-current)"
    if [[ "$origin" != "$url" || "$branch" != "18.0" ]]; then
        printf 'Expected %s on branch 18.0 at %s; found %s on %s\n' \
            "$url" "$destination" "$origin" "$branch" >&2
        return 1
    fi
    if ! git -C "$destination" diff --quiet ||
        ! git -C "$destination" diff --cached --quiet ||
        [[ -n "$(git -C "$destination" ls-files --others --exclude-standard)" ]]; then
        printf 'Refusing to update modified checkout: %s\n' "$destination" >&2
        return 1
    fi
    git -C "$destination" fetch --depth 1 origin 18.0
    git -C "$destination" merge --ff-only FETCH_HEAD
}

clone_or_update https://github.com/odoo/odoo.git runtime/odoo
clone_or_update https://github.com/OCA/sign.git oca_addons/sign
clone_or_update https://github.com/OCA/account-financial-reporting.git oca_addons/account-financial-reporting
clone_or_update https://github.com/OCA/reporting-engine.git oca_addons/reporting-engine
clone_or_update https://github.com/OCA/server-ux.git oca_addons/server-ux
clone_or_update https://github.com/OCA/helpdesk.git oca_addons/helpdesk
clone_or_update https://github.com/OCA/knowledge.git oca_addons/knowledge
clone_or_update https://github.com/OCA/server-tools.git oca_addons/server-tools

python3 -m venv runtime/venv
PYTHON="$ROOT_DIR/runtime/venv/bin/python"
"$PYTHON" -m pip install --upgrade pip

for requirements in \
    runtime/odoo/requirements.txt \
    oca_addons/sign/requirements.txt \
    oca_addons/account-financial-reporting/requirements.txt \
    oca_addons/reporting-engine/requirements.txt \
    oca_addons/server-ux/requirements.txt \
    oca_addons/helpdesk/requirements.txt \
    oca_addons/knowledge/requirements.txt \
    oca_addons/server-tools/requirements.txt; do
    if [[ -f "$requirements" ]]; then
        "$PYTHON" -m pip install -r "$requirements"
    fi
done

"$PYTHON" -m pip install google-genai openpyxl pypdf python-docx
printf 'Odoo and OCA 18.0 stack is ready. Python: %s\n' "$PYTHON"
