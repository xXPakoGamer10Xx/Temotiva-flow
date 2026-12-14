import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { buildSeedData } from '../src/domain/seed';
import type { Department } from '../src/domain/enums';

/**
 * Inicialización de la base de datos PostgreSQL (Vercel / producción).
 *
 *   npm run db:setup -- --admin=tu-correo@gmail.com
 *
 * Por defecto SOLO crea el esquema, las fases, los items de compuerta y la
 * persona administradora inicial: nada de personas ni iniciativas ficticias
 * (SEGURIDAD.md §9.4 y §11: no se puebla un entorno accesible por red con
 * datos de demostración, y la lista de acceso solo debe contener personas reales).
 *
 * `--demo` añade además la semilla ficticia completa, solo para bases de pruebas.
 */

const envLocalPath = join(process.cwd(), '.env.local');
if (existsSync(envLocalPath)) {
  for (const line of readFileSync(envLocalPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const connectionString =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.STORAGE_URL ||
  process.env.STORAGE_DATABASE_URL;

if (!connectionString) {
  console.error('\n❌ ERROR: DATABASE_URL o POSTGRES_URL no está definida.');
  console.error('Defínela en .env.local o pásala al comando:\n');
  console.error('DATABASE_URL="postgres://..." npm run db:setup -- --admin=tu-correo@gmail.com\n');
  process.exit(1);
}

const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
const pool = new Pool({
  connectionString,
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Los identificadores legibles de la semilla (`CHK-DEV-4`, `DEP-0001`,
 * `LOG-0001`) no son UUID, pero el DDL los exige. Se derivan de forma
 * determinista para que las referencias entre tablas sigan casando.
 */
function toUuid(id: string): string {
  if (UUID_RE.test(id)) return id;
  const h = createHash('sha1').update(`temotiva-flow:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const orNull = (id: string | null): string | null => (id ? toUuid(id) : null);

const ALL_DEPARTMENTS: Department[] = [
  'PRODUCT',
  'PSYCHOLOGY',
  'LEGAL',
  'DESIGN',
  'TECH',
  'QA',
  'CYBER',
  'HR',
  'FINANCE',
  'MARKETING',
];

async function run(): Promise<void> {
  const client = await pool.connect();
  console.log('\n🚀 Conectado a PostgreSQL...');

  const demo = process.argv.includes('--demo');
  const adminArg = process.argv.find((a) => a.startsWith('--admin='));
  const adminEmail = (adminArg ? adminArg.split('=')[1] : process.env.INITIAL_ADMIN_EMAIL)?.trim().toLowerCase();

  if (!adminEmail && !demo) {
    console.error('\n❌ Falta el correo del administrador inicial: sin él nadie podría entrar.');
    console.error('Usa: npm run db:setup -- --admin=tu-correo@gmail.com\n');
    client.release();
    await pool.end();
    process.exit(1);
  }

  try {
    const checkTable = await client.query(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'initiatives') AS exists`,
    );

    if (!checkTable.rows[0]?.exists) {
      console.log('📦 Aplicando esquema desde db/01-schema.sql...');
      await client.query(readFileSync(join(process.cwd(), 'db', '01-schema.sql'), 'utf8'));
      console.log('✅ Esquema aplicado.');
    } else {
      console.log('ℹ️ Las tablas ya existen.');
    }

    // Migraciones idempotentes sobre bases ya creadas: se aplican siempre.
    console.log('📦 Aplicando migraciones (db/02-feedback-v1.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '02-feedback-v1.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/03-documents.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '03-documents.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/04-area-links-tasks.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '04-area-links-tasks.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/05-api-tokens.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '05-api-tokens.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/06-department-requests.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '06-department-requests.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/07-department-request-attachments.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '07-department-request-attachments.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/08-push-subscriptions.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '08-push-subscriptions.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/09-tech-sprints.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '09-tech-sprints.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/10-department-request-target-user.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '10-department-request-target-user.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/11-dept-task-reads.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '11-dept-task-reads.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/12-initiative-signoffs-notes.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '12-initiative-signoffs-notes.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/13-dept-task-notes.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '13-dept-task-notes.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/14-dept-task-priority.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '14-dept-task-priority.sql'), 'utf8'));

    console.log('📦 Aplicando migraciones (db/15-product-ideas.sql)...');
    await client.query(readFileSync(join(process.cwd(), 'db', '15-product-ideas.sql'), 'utf8'));

    const seed = buildSeedData();
    const stageCount = Number((await client.query('SELECT COUNT(*)::int AS c FROM workflow_stages')).rows[0].c);

    await client.query('BEGIN');

    if (stageCount === 0) {
      console.log('🌱 Sembrando fases y compuertas...');
      for (const stage of seed.stages) {
        await client.query(
          `INSERT INTO workflow_stages (id, key, name, order_index, default_owner_department, sle_hours, wip_limit, is_active, purpose)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
          [stage.id, stage.key, stage.name, stage.orderIndex, stage.defaultOwnerDepartment, stage.sleHours, stage.wipLimit, stage.isActive, stage.purpose],
        );
      }
      // Mantiene la secuencia SERIAL por delante de los ids explícitos.
      await client.query(`SELECT setval(pg_get_serial_sequence('workflow_stages', 'id'), (SELECT MAX(id) FROM workflow_stages))`);

      for (const item of seed.checklistItems) {
        await client.query(
          `INSERT INTO stage_checklists (id, stage_id, label, description, order_index, is_mandatory, responsible_department, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
          [toUuid(item.id), item.stageId, item.label, item.description, item.orderIndex, item.isMandatory, item.responsibleDepartment, item.createdAt],
        );
      }
    } else {
      console.log('ℹ️ Las fases ya estaban sembradas.');
    }

    if (demo) {
      console.log('🧪 Modo --demo: insertando personas e iniciativas FICTICIAS...');
      for (const user of seed.users) {
        await client.query(
          `INSERT INTO users (id, name, email, role, is_active, is_anonymized, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
          [user.id, user.name, user.email, user.role, user.isActive, user.isAnonymized, user.createdAt],
        );
        for (const dept of user.departments) {
          await client.query(`INSERT INTO user_departments (user_id, department) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [user.id, dept]);
        }
      }

      for (const init of seed.initiatives) {
        await client.query(
          `INSERT INTO initiatives (
            id, title, description, priority, priority_reason, current_stage_id, owner_department,
            current_assignee_id, created_by, is_blocked, stop_reason, blocked_description,
            manual_stop_reason, manual_stop_description, blocked_since, blocked_started_at,
            blocked_ms_in_stage, current_task, links, is_archived, stage_entered_at, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
          ON CONFLICT (id) DO NOTHING`,
          [
            init.id, init.title, init.description, init.priority, init.priorityReason, init.currentStageId,
            init.ownerDepartment, init.currentAssigneeId, init.createdBy, init.isBlocked, init.stopReason,
            init.blockedDescription, init.manualStopReason, init.manualStopDescription, init.blockedSince,
            init.blockedStartedAt, init.blockedMsInStage, init.currentTask, JSON.stringify(init.links ?? []),
            init.isArchived, init.stageEnteredAt, init.createdAt, init.updatedAt,
          ],
        );
      }

      for (const val of seed.checklistValues) {
        await client.query(
          `INSERT INTO initiative_checklist_values (initiative_id, checklist_id, is_completed, completed_by, completed_at)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [val.initiativeId, toUuid(val.checklistId), val.isCompleted, val.completedBy, val.completedAt],
        );
      }

      for (const dep of seed.dependencies) {
        await client.query(
          `INSERT INTO initiative_dependencies (
            id, initiative_id, requested_by, target_department, help_type, is_blocking, description,
            checklist_item_id, status, resolution_notes, resolved_by, created_at, resolved_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO NOTHING`,
          [
            toUuid(dep.id), dep.initiativeId, dep.requestedBy, dep.targetDepartment, dep.helpType, dep.isBlocking,
            dep.description, orNull(dep.checklistItemId), dep.status, dep.resolutionNotes, dep.resolvedBy,
            dep.createdAt, dep.resolvedAt,
          ],
        );
      }

      for (const entry of seed.activityLog) {
        await client.query(
          `INSERT INTO activity_log (
            id, initiative_id, user_id, action_type, from_stage_id, to_stage_id,
            field_name, old_value, new_value, override_metadata, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING`,
          [
            toUuid(entry.id), entry.initiativeId, entry.userId, entry.actionType, entry.fromStageId, entry.toStageId,
            entry.fieldName, entry.oldValue != null ? JSON.stringify(entry.oldValue) : null,
            entry.newValue != null ? JSON.stringify(entry.newValue) : null,
            entry.overrideMetadata ? JSON.stringify(entry.overrideMetadata) : null, entry.createdAt,
          ],
        );
      }
      // Spec 006: tareas de área de la demo con sus notas de seguimiento.
      for (const task of seed.deptTasks ?? []) {
        await client.query(
          `INSERT INTO dept_tasks (
            id, title, description, department, status, assignee_id, initiative_id, due_date, created_by, created_at, updated_at,
            is_archived, code, estimated_hours, sprint_id, priority
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (id) DO NOTHING`,
          [
            task.id, task.title, task.description, task.department, task.status, task.assigneeId, task.initiativeId,
            task.dueDate, task.createdBy, task.createdAt, task.updatedAt, task.isArchived, task.code, task.estimatedHours,
            task.sprintId, task.priority,
          ],
        );
      }
      for (const note of seed.deptTaskNotes ?? []) {
        await client.query(
          `INSERT INTO dept_task_notes (
            id, task_id, kind, body, author_id, author_department, created_at, version, edited_at, edited_by,
            is_removed, removed_by, removed_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO NOTHING`,
          [
            note.id, note.taskId, note.kind, note.body, note.authorId, note.authorDepartment, note.createdAt, note.version,
            note.editedAt, note.editedBy, note.isRemoved, note.removedBy, note.removedAt,
          ],
        );
      }
      for (const revision of seed.deptTaskNoteRevisions ?? []) {
        await client.query(
          `INSERT INTO dept_task_note_revisions (id, note_id, version, kind, body, replaced_by, replaced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
          [revision.id, revision.noteId, revision.version, revision.kind, revision.body, revision.replacedBy, revision.replacedAt],
        );
      }

      // Ideas / Backlog de la demo (ficticias).
      for (const idea of seed.productIdeas ?? []) {
        await client.query(
          `INSERT INTO product_ideas (
            id, title, description, proposing_department, expected_impact, impact_notes, status, status_reason,
            status_changed_by, status_changed_at, promoted_initiative_id, created_by, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING`,
          [
            idea.id, idea.title, idea.description, idea.proposingDepartment, idea.expectedImpact, idea.impactNotes,
            idea.status, idea.statusReason, idea.statusChangedBy, idea.statusChangedAt, idea.promotedInitiativeId,
            idea.createdBy, idea.createdAt, idea.updatedAt,
          ],
        );
      }
      for (const comment of seed.productIdeaComments ?? []) {
        await client.query(
          `INSERT INTO product_idea_comments (id, idea_id, body, author_id, author_department, created_at)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
          [comment.id, comment.ideaId, comment.body, comment.authorId, comment.authorDepartment, comment.createdAt],
        );
      }
      for (const support of seed.productIdeaSupports ?? []) {
        await client.query(
          `INSERT INTO product_idea_supports (idea_id, user_id, is_active, updated_at)
           VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [support.ideaId, support.userId, support.isActive, support.updatedAt],
        );
      }

      // Spec 005: finalización, aprobaciones por área y notas de avance de la demo.
      for (const init of seed.initiatives) {
        if (!init.finalizedAt) continue;
        await client.query(`UPDATE initiatives SET finalized_at = $2, finalized_by = $3 WHERE id = $1 AND finalized_at IS NULL`, [
          init.id, init.finalizedAt, init.finalizedBy ?? null,
        ]);
      }
      for (const signoff of seed.stageSignoffs ?? []) {
        await client.query(
          `INSERT INTO initiative_stage_signoffs (
            initiative_id, stage_id, department, is_approved, approved_by, approved_at, note, no_observations, tshirt_size, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
          [
            signoff.initiativeId, signoff.stageId, signoff.department, signoff.isApproved, signoff.approvedBy,
            signoff.approvedAt, signoff.note, signoff.noObservations, signoff.tshirtSize, signoff.updatedAt,
          ],
        );
      }
      for (const note of seed.stageNotes ?? []) {
        await client.query(
          `INSERT INTO initiative_stage_notes (
            id, initiative_id, from_stage_id, to_stage_id, note, author_id, author_departments, is_override, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7::department_enum[],$8,$9) ON CONFLICT (id) DO NOTHING`,
          [
            toUuid(note.id), note.initiativeId, note.fromStageId, note.toStageId, note.note, note.authorId,
            note.authorDepartments, note.isOverride, note.createdAt,
          ],
        );
      }
    }

    if (adminEmail) {
      console.log(`🔑 Registrando administrador inicial (${adminEmail})...`);
      const existing = await client.query('SELECT id FROM users WHERE LOWER(email) = $1', [adminEmail]);
      let id: string;
      if (existing.rows.length === 0) {
        id = randomUUID();
        await client.query(
          `INSERT INTO users (id, name, email, role, is_active, is_anonymized, created_at)
           VALUES ($1, $2, $3, 'EXECUTIVE', true, false, NOW())`,
          [id, 'Administración', adminEmail],
        );
      } else {
        id = existing.rows[0].id;
        await client.query(`UPDATE users SET role = 'EXECUTIVE', is_active = true WHERE id = $1`, [id]);
      }
      for (const dept of ALL_DEPARTMENTS) {
        await client.query(`INSERT INTO user_departments (user_id, department) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, dept]);
      }
    }

    await client.query('COMMIT');
    console.log('\n🎉 Inicialización completada.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('❌ Error durante la inicialización:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
