#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$project_root"
bash scripts/check-calendar-automatic-recovery.sh
node tests/calendar-audit-postgres.test.cjs
node --test tests/calendar-dashboard-greeting.test.cjs
node --test tests/calendar-fixed-schedule.test.cjs tests/calendar-fixed-schedule-postgres.test.cjs tests/calendar-day-layout-browser.cjs

node --check app/calendario-studio/js/pt-hours-report.js
node --check app/calendario-studio/js/pt-availability-overview.js
node --check app/calendario-studio/js/app.js
node --check app/calendario-studio/js/services.js
node --check app/calendario-studio/js/clients.js
node --check app/calendario-studio/js/supabase.js
node --check app/calendario-studio/js/client-journey-scoring.js
node --check app/calendario-studio/js/client-journey-model.js
node --check app/calendario-studio/js/client-journey.js
node --check netlify/functions/pt-access-email.js
node --check netlify/functions/lib/pt-auth.js
node --check netlify/functions/pt-data.js
node --check netlify/functions/apple-calendar.js
node --test tests/calendar-function-build.test.cjs tests/whatsapp-agenda-template.test.mjs tests/whatsapp-matrix-scheduling.test.mjs tests/whatsapp-client-matrices.test.mjs tests/whatsapp-client-postgres.test.mjs tests/whatsapp-messages-production.test.mjs tests/whatsapp-delivery-production.test.mjs
node tests/whatsapp-agenda-template-browser.cjs
node --test tests/calendar-expected-renewals.test.cjs tests/calendar-cycle-sequence.test.cjs tests/calendar-cycle-sequence-concurrency.test.cjs
node tests/calendar-cycle-sequence-browser.cjs
node --test tests/calendar-empty-renewal-recovery.test.cjs
node tests/calendar-empty-renewal-browser.cjs
node tests/apple-calendar-professional.test.cjs
node tests/calendar-release-regression.cjs
node --test tests/calendar-pt-client-transfer.test.cjs
node tools/coaching-editor/check-calendar-clients.cjs
node tests/client-journey.test.cjs
node tests/client-journey-scoring.test.cjs
node --test tests/calendar-package-schedule.test.cjs tests/calendar-pair-reactivation.test.cjs tests/calendar-package-schedule-concurrency.test.cjs
node --test tests/calendar-regenerate-pt-schedule.test.cjs
node tests/calendar-schedule-workflows-browser.cjs
node --test tests/calendar-package-lessons-browser.cjs tests/calendar-renewal-layout-browser.cjs tests/calendar-expected-renewals-browser.cjs
node --test tests/calendar-join-pair.test.cjs tests/calendar-join-pair-concurrency.test.cjs
node tests/calendar-join-pair-browser.cjs
node --test tests/calendar-charged-absence.test.cjs
node --test tests/calendar-archived-hours.test.cjs tests/calendar-package-suspension.test.cjs tests/calendar-pair-solo-recovery.test.cjs
node --test tests/calendar-exhausted-edit.test.cjs
node --test tests/calendar-appointment-session-edit.test.cjs
node --test tests/calendar-runtime-timeout.test.cjs
node --test tests/pt-hours-report.test.cjs
node tests/pt-program-persistence.test.cjs
node tests/pt-hand-grip.test.cjs
node tests/package-cycle-confirmation.test.cjs
node tests/package-renewal-ledger.test.cjs
node tests/package-payment-prefill.test.cjs
node tests/package-payment-persistence.test.cjs
node --test tests/package-service-allocation.test.cjs tests/calendar-shared-finance.test.cjs tests/calendar-shared-finance-sql.test.cjs tests/calendar-payment-open-renewal.test.cjs
node --test tests/studio-calendar-protocol.test.cjs tests/calendar-complete-read.test.cjs tests/calendar-refresh.test.cjs tests/calendar-client-startup.test.cjs tests/calendar-package-read.test.cjs
node tests/acquisition-existing-client.test.cjs
node tests/acquisition-nutrition-section.test.cjs
node tests/acquisition-links.test.cjs
node tests/consent-anamnesis-regression.cjs
node tests/consent-data-integrity.test.cjs

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  critical_paths=(
    tests/calendar-audit-postgres.test.cjs
    tests/calendar-dashboard-greeting.test.cjs
    supabase/migrations/20261207173110_calendar_pt_existing_appointment_ownership.sql
    app/calendario-studio/comunicazioni.html
    app/calendario-studio/js/comunicazioni.js
    app/calendario-studio/js/whatsapp-agenda-text.js
    netlify/functions/lib/whatsapp-agenda-document.mjs
    netlify/functions/lib/whatsapp-agenda-text.js
    netlify/functions/lib/whatsapp-agenda.js
    netlify/functions/lib/whatsapp-compose.mjs
    netlify/functions/lib/whatsapp-templates.mjs
    tests/whatsapp-agenda-template.test.mjs
    tests/whatsapp-agenda-template-browser.cjs
    netlify/functions/whatsapp-matrix-scheduled.mjs
    netlify/functions/whatsapp-matrix-worker-background.mjs
    netlify/functions/lib/whatsapp-matrix-engine.mjs
    netlify/functions/lib/whatsapp-matrix-time.mjs
    netlify/functions/lib/whatsapp-agenda-rules-store.mjs
    netlify/functions/lib/whatsapp-messages-handler.mjs
    tests/whatsapp-matrix-scheduling.test.mjs
    tests/whatsapp-client-matrices.test.mjs
    tests/whatsapp-client-postgres.test.mjs
    app/calendario-studio/js/whatsapp-client-models.js
    config/whatsapp-client-templates.json
    netlify/functions/lib/whatsapp-client-models.js
    netlify/functions/lib/whatsapp-client-service.mjs
    tests/helpers/calendar-private-route.cjs
    tests/calendar-renewal-cancelled-history.test.cjs
    supabase/migrations/20261116181624_calendar_preserve_cancelled_renewal_history.sql
    tests/calendar-expected-renewals.test.cjs
    tests/calendar-cycle-sequence.test.cjs
    tests/calendar-cycle-sequence-concurrency.test.cjs
    tests/calendar-cycle-sequence-browser.cjs
    supabase/migrations/20261116174042_calendar_cycle_recovery_sequence.sql
    tests/calendar-empty-renewal-recovery.test.cjs
    tests/calendar-empty-renewal-browser.cjs
    supabase/migrations/20261116164805_calendar_restore_empty_renewal.sql
    tests/calendar-join-pair-concurrency.test.cjs
    tests/calendar-join-pair.test.cjs
    tests/calendar-join-pair-browser.cjs
    tests/helpers/calendar-join-pair-db.cjs
    supabase/migrations/20261112112856_calendar_join_pair_sessions.sql
    tests/calendar-function-build.test.cjs
    tools/prepare-calendar-shared-function.cjs
    tests/calendar-package-schedule.test.cjs
    tests/calendar-pair-reactivation.test.cjs
    tests/calendar-package-schedule-concurrency.test.cjs
    tests/calendar-schedule-workflows-browser.cjs
    tests/calendar-regenerate-pt-schedule.test.cjs
    tests/calendar-pt-client-transfer.test.cjs
    tests/client-transfer-regression.cjs
    supabase/migrations/20261206182000_calendar_regenerate_pt_schedule.sql
    supabase/migrations/20261128103049_calendar_pt_client_transfer.sql
    tests/calendar-package-lessons-browser.cjs
    tests/calendar-renewal-layout-browser.cjs
    tests/calendar-expected-renewals-browser.cjs
    supabase/migrations/20261112103135_calendar_package_schedule.sql
    supabase/migrations/20261112104008_calendar_reactivate_historical_pair.sql
    netlify/functions/lib/expected-renewals.js
    tests/calendar-pair-solo-recovery.test.cjs
    tests/calendar-pair-solo-recovery-browser.cjs
    tests/calendar-pair-solo-concurrency.test.cjs
    supabase/migrations/20261111100621_calendar_pair_solo_recovery.sql
    tests/calendar-package-suspension.test.cjs
    tests/calendar-package-suspension-concurrency.test.cjs
    supabase/migrations/20261111091927_calendar_package_suspension.sql
    scripts/check-calendar-automatic-recovery.sh
    tests/calendar-automatic-recovery.test.cjs
    tests/calendar-automatic-recovery-concurrency.test.cjs
    tests/calendar-automatic-recovery-browser.cjs
    tests/helpers/calendar-recovery-db.cjs
    supabase/migrations/20261106114015_calendar_automatic_recovery.sql
    app/calendario-studio
    app/acquisizione/index.html
    app/anamnesi-cliente/index.html
    app/portale-personal-trainer
    netlify/functions/pt-access-email.js
    netlify/functions/lib/pt-auth.js
    netlify/functions/pt-data.js
    netlify/functions/apple-calendar.js
    tests/pt-hours-report.test.cjs
    tests/pt-hours-report-browser.cjs
    tests/calendar-exhausted-edit.test.cjs
    tests/calendar-exhausted-edit-browser.cjs
    tests/calendar-archived-hours.test.cjs
    tests/calendar-archived-hours-browser.cjs
    tests/calendar-charged-absence.test.cjs
    tests/calendar-charged-absence-postgres.test.cjs
    tests/calendar-charged-absence-browser.cjs
    supabase/migrations/20261012063548_calendar_charged_absence.sql
    tests/client-journey-scoring.test.cjs
    tests/client-journey.test.cjs
    tests/client-journey-browser.cjs
    tests/calendar-release-regression.cjs
    tests/pt-program-persistence.test.cjs
    tests/pt-hand-grip.test.cjs
    tests/package-cycle-confirmation.test.cjs
    tests/package-renewal-ledger.test.cjs
    tests/package-payment-prefill.test.cjs
    tests/calendar-ui-census-browser.cjs
    tests/calendar-invoice-browser.cjs
    tests/calendar-refresh.test.cjs
    tests/calendar-refresh-browser.cjs
    tests/calendar-complete-read.test.cjs
    tests/studio-calendar-protocol.test.cjs
    tests/package-payment-persistence.test.cjs
    tests/acquisition-existing-client.test.cjs
    tests/acquisition-nutrition-section.test.cjs
    tests/acquisition-links.test.cjs
    tests/consent-anamnesis-regression.cjs
    tests/consent-data-integrity.test.cjs
    scripts/check-calendar-release.sh
    app/calendario-studio/css/calendar.css
    app/calendario-studio/js/app.js
    app/calendario-studio/js/calendar-audit.js
    app/calendario-studio/js/supabase.js
    app/calendario-studio/js/package-ledger.js
    app/calendario-studio/js/shared-finance.js
    netlify/functions/lib/calendar-audit-endpoint.js
    netlify/functions/calendar-client-finance.js
    netlify/functions/lib/calendar-client-finance.js
    supabase/migrations/20261030183151_calendar_shared_client_finance.sql
    scripts/check-calendar-shared-finance.sh
    tools/prepare-calendar-shared-function.cjs
    tests/package-service-allocation.test.cjs
    tests/calendar-shared-finance.test.cjs
    tests/calendar-shared-finance-sql.test.cjs
    tests/calendar-payment-open-renewal.test.cjs
    tests/calendar-shared-finance-browser.cjs
    tests/calendar-invoice-browser.cjs
    tests/calendar-ui-census-browser.cjs
  )
  if ! git diff --quiet -- "${critical_paths[@]}" || ! git diff --cached --quiet -- "${critical_paths[@]}"; then
    echo "BLOCCATO: i file critici del Calendario non sono tutti salvati in un commit." >&2
    exit 1
  fi
fi

echo "OK: pacchetto Calendario completo e verificato."
