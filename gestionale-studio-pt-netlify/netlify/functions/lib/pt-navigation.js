const PROGRAM_SELECT = 'id,cliente_id,created_at,updated_at,sid:data->>id,program_name:data->>name,period:data->>period,archived:data->archived,archived_at:data->>archived_at,assigned_at:data->>assigned_at,trainer_id:data->>trainer_id,state_name:data->pt_studio_state->meta->>name,state_period:data->pt_studio_state->meta->>period,state_assigned_at:data->pt_studio_state->meta->>assignedAt,legacy_name:data->studio_state->meta->>name,legacy_period:data->studio_state->meta->>period,legacy_assigned_at:data->studio_state->meta->>assignedAt';
function programSummary(row) {
  const data = row.data || {}, meta = (data.pt_studio_state || data.studio_state || {}).meta || {};
  return { id: row.id, cliente_id: row.cliente_id, created_at: row.created_at, updated_at: row.updated_at, summaryOnly: true,
    data: { id: row.sid || data.id || row.id, name: row.state_name || row.legacy_name || row.program_name || meta.name || data.name || '',
      period: row.period || row.state_period || row.legacy_period || data.period || meta.period || '',
      assigned_at: row.state_assigned_at || row.legacy_assigned_at || row.assigned_at || meta.assignedAt || data.assigned_at || row.created_at || '',
      archived: row.archived === true || data.archived === true, archived_at: row.archived_at || data.archived_at || '',
      trainer_id: row.trainer_id || data.trainer_id || '' } };
}
function clientSummary(client) {
  return Object.fromEntries(['id','nome','cognome','email','telefono','active','stato_abbonamento','obiettivo','pt_assegnato','trainer_id','operator_id','session_access','pending_session_pt_ids']
    .filter(key => client[key] !== undefined).map(key => [key, client[key]]));
}
module.exports = { PROGRAM_SELECT, programSummary, clientSummary };
