/**
 * @file TaskDetailDialog.tsx
 * @module modules/projetos
 *
 * Diálogo de detalhe de tarefa (2.0): título/descrição, prazo, responsável
 * único, visibilidade, dependência, comentários (com apontamento de tempo em
 * horas/minutos) e anexos. Mostra o total de tempo apontado. Permite editar o
 * título da tarefa e o texto/tempo de um comentário já registrado, e excluir a
 * tarefa, com confirmação que informa o que será perdido.
 */

import { useState } from "react";
import {
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Button, Stack, Typography, Divider,
  List, ListItem, ListItemText, IconButton, TextField, MenuItem, CircularProgress,
  FormControlLabel, Switch, Chip, Box, Alert,
} from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import DownloadIcon from "@mui/icons-material/Download";
import {
  useTask, useAddTaskComment, useSetAssignee, useUpdateTask, useUploadAttachment, useDeleteAttachment, useTasks,
  useDeleteTask, useUpdateTaskComment,
} from "./hooks.js";
import { useCan } from "../../core/rbac/can.js";
import { downloadAttachment, type ProjectMember, type Comment } from "../../core/api/projetos.js";
import { fmtBytes, fmtMinutes } from "./format.js";
import { CustomFieldsEditor } from "../../core/ui/CustomFieldsEditor.js";

/** Props do diálogo. */
interface Props {
  taskId: string | null;
  projectId: string;
  members: ProjectMember[];
  onClose: () => void;
}

/**
 * Diálogo de detalhe de tarefa.
 *
 * @param props - Tarefa selecionada, projeto, membros e callback de fechar.
 * @returns O diálogo, ou vazio se nenhuma tarefa selecionada.
 */
export function TaskDetailDialog({ taskId, projectId, members, onClose }: Props): JSX.Element | null {
  const can = useCan();
  const { data: task, isLoading } = useTask(taskId ?? "");
  const { data: allTasks } = useTasks(projectId);

  const addComment = useAddTaskComment(taskId ?? "", projectId);
  const setAssignee = useSetAssignee(taskId ?? "", projectId);
  const updateTask = useUpdateTask(taskId ?? "", projectId);
  const upload = useUploadAttachment(taskId ?? "");
  const removeAttachment = useDeleteAttachment(taskId ?? "");
  const removeTask = useDeleteTask(taskId ?? "", projectId);
  const updateComment = useUpdateTaskComment(taskId ?? "", projectId);

  const [comment, setComment] = useState("");
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!taskId) return null;

  const canComment = can("projetos:comentario:criar");
  const canAssign = can("projetos:tarefa:atribuir");
  const canEdit = can("projetos:tarefa:editar");
  const canUpload = can("projetos:anexo:enviar");
  const canDeleteAtt = can("projetos:anexo:excluir");
  const canDeleteTask = can("projetos:tarefa:excluir");

  /** Exclui a tarefa e fecha o diálogo; em caso de erro, mantém a confirmação aberta com a mensagem. */
  function doDeleteTask(): void {
    removeTask.mutate(undefined, {
      onSuccess: () => { setConfirmDelete(false); onClose(); },
    });
  }

  const memberName = (id: string | null): string => id ? (members.find((m) => m.user_id === id)?.full_name ?? id) : "—";

  function submitComment(): void {
    const totalMin = (Number(hours) || 0) * 60 + (Number(minutes) || 0);
    if (!comment.trim() && totalMin === 0) return;
    addComment.mutate({ body: comment.trim() || "(apontamento de tempo)", minutes: totalMin });
    setComment(""); setHours(""); setMinutes("");
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      {isLoading || !task ? (
        <DialogContent><CircularProgress /></DialogContent>
      ) : (
        <>
          <TaskTitle
            key={task.id}
            title={task.title}
            canEdit={canEdit}
            onSave={(value) => updateTask.mutate({ title: value })}
            saving={updateTask.isPending}
          />
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TaskDescription
                key={task.id}
                description={task.description}
                canEdit={canEdit}
                onSave={(value) => updateTask.mutate({ description: value })}
                saving={updateTask.isPending}
              />


              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {task.due_date && <Chip size="small" label={`Prazo: ${new Date(task.due_date).toLocaleDateString("pt-BR")}`} />}
                <Chip size="small" label={`Tempo: ${fmtMinutes(task.minutes_total)}`} />
                {!task.visible_to_all && <Chip size="small" color="warning" label="Visibilidade restrita" />}
              </Stack>

              <Divider textAlign="left"><Typography variant="caption">Responsável</Typography></Divider>
              {canAssign ? (
                <TextField
                  select size="small" fullWidth label="Responsável"
                  value={task.assignee_user_id ?? ""}
                  onChange={(e) => setAssignee.mutate(e.target.value || null)}
                >
                  <MenuItem value="">—</MenuItem>
                  {members.map((m) => <MenuItem key={m.user_id} value={m.user_id}>{m.full_name ?? m.email}</MenuItem>)}
                </TextField>
              ) : (
                <Typography variant="body2">{memberName(task.assignee_user_id)}</Typography>
              )}

              {canEdit && (
                <>
                  <Divider textAlign="left"><Typography variant="caption">Configurações</Typography></Divider>
                  <Stack direction="row" spacing={2}>
                    <TextField
                      label="Prazo" type="date" size="small" fullWidth
                      value={task.due_date ? task.due_date.slice(0, 10) : ""}
                      onChange={(e) => updateTask.mutate({ due_date: e.target.value })}
                      InputLabelProps={{ shrink: true }}
                    />
                    <TextField
                      select size="small" fullWidth label="Depende de"
                      value={task.depends_on_task_id ?? ""}
                      onChange={(e) => updateTask.mutate({ depends_on_task_id: e.target.value || null })}
                    >
                      <MenuItem value="">Nenhuma</MenuItem>
                      {(allTasks ?? []).filter((t) => t.id !== task.id).map((t) => (
                        <MenuItem key={t.id} value={t.id}>{t.title}</MenuItem>
                      ))}
                    </TextField>
                  </Stack>
                  <FormControlLabel
                    control={<Switch checked={task.visible_to_all} onChange={(e) => updateTask.mutate({ visible_to_all: e.target.checked })} />}
                    label="Visível a todos os participantes do projeto"
                  />
                </>
              )}

              <Divider textAlign="left"><Typography variant="caption">Campos personalizados</Typography></Divider>
              <CustomFieldsEditor entity="projetos_task" entityId={task.id} />

              <Divider textAlign="left"><Typography variant="caption">Anexos</Typography></Divider>
              <List dense>
                {task.attachments.map((a) => (
                  <ListItem
                    key={a.id}
                    secondaryAction={
                      <Stack direction="row" spacing={0.5}>
                        <IconButton size="small" aria-label="baixar" onClick={() => { void downloadAttachment(a); }}>
                          <DownloadIcon fontSize="small" />
                        </IconButton>
                        {canDeleteAtt && (
                          <IconButton size="small" aria-label="excluir" onClick={() => removeAttachment.mutate(a.id)}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    }
                  >
                    <ListItemText primary={a.original_name} secondary={fmtBytes(a.size_bytes)} />
                  </ListItem>
                ))}
                {task.attachments.length === 0 && <Typography variant="caption" color="text.secondary">Sem anexos.</Typography>}
              </List>
              {canUpload && (
                <Button variant="outlined" component="label" disabled={upload.isPending}>
                  Enviar anexo
                  <input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
                </Button>
              )}

              <Divider textAlign="left"><Typography variant="caption">Comentários e apontamentos</Typography></Divider>
              <List dense>
                {task.comments.map((c) => (
                  <TaskCommentItem
                    key={c.id}
                    comment={c}
                    canEdit={canEdit}
                    saving={updateComment.isPending}
                    onSave={(body, minutes) => updateComment.mutateAsync({ commentId: c.id, body, minutes })}
                  />
                ))}
                {task.comments.length === 0 && <Typography variant="caption" color="text.secondary">Sem comentários.</Typography>}
              </List>
              {canComment && (
                <Stack spacing={1}>
                  <TextField
                    size="small" fullWidth placeholder="Adicionar comentário…" multiline maxRows={4}
                    value={comment} onChange={(e) => setComment(e.target.value)}
                  />
                  <Stack direction="row" spacing={1} alignItems="center">
                    <TextField size="small" type="number" label="Horas" sx={{ width: 100 }} value={hours} onChange={(e) => setHours(e.target.value)} />
                    <TextField size="small" type="number" label="Minutos" sx={{ width: 100 }} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                    <Button variant="outlined" onClick={submitComment} disabled={addComment.isPending}>Registrar</Button>
                  </Stack>
                </Stack>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            {canDeleteTask && (
              <Button color="error" startIcon={<DeleteIcon />} onClick={() => { removeTask.reset(); setConfirmDelete(true); }} sx={{ mr: "auto" }}>
                Excluir tarefa
              </Button>
            )}
            <Button onClick={onClose}>Fechar</Button>
          </DialogActions>

          <Dialog open={confirmDelete} onClose={() => { if (!removeTask.isPending) setConfirmDelete(false); }} maxWidth="xs" fullWidth>
            <DialogTitle>Excluir tarefa?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                A tarefa <strong>{task.title}</strong> será excluída definitivamente. Isso não pode ser desfeito.
              </DialogContentText>
              {(task.minutes_total > 0 || task.comments.length > 0 || task.attachments.length > 0) && (
                <Alert severity="warning" sx={{ mt: 2 }}>
                  Também serão apagados:
                  <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
                    {task.minutes_total > 0 && (
                      <li><strong>{fmtMinutes(task.minutes_total)}</strong> de tempo registrado (sai do total de horas e do custo do projeto)</li>
                    )}
                    {task.comments.length > 0 && <li>{task.comments.length} comentário(s)</li>}
                    {task.attachments.length > 0 && <li>{task.attachments.length} anexo(s)</li>}
                  </ul>
                </Alert>
              )}
              {removeTask.isError && (
                <Alert severity="error" sx={{ mt: 2 }}>{removeTask.error.message}</Alert>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDelete(false)} disabled={removeTask.isPending}>Cancelar</Button>
              <Button color="error" variant="contained" onClick={doDeleteTask} disabled={removeTask.isPending}>
                Excluir
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </Dialog>
  );
}

/**
 * Bloco de descrição da tarefa: exibe o texto e, para quem pode editar, permite
 * alternar para um campo multilinha e salvar. Mostra um placeholder quando
 * vazia (para quem edita) ou nada (para quem só visualiza).
 *
 * @param props - Descrição atual, permissão de edição, callback de salvar e flag de salvamento.
 * @returns O bloco de descrição.
 */
function TaskDescription({
  description, canEdit, onSave, saving,
}: {
  description: string | null;
  canEdit: boolean;
  onSave: (value: string) => void;
  saving: boolean;
}): JSX.Element | null {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(description ?? "");

  if (editing) {
    return (
      <Box>
        <Typography variant="caption" color="text.secondary">Descrição</Typography>
        <TextField
          fullWidth multiline minRows={3} size="small" autoFocus
          value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Descreva a tarefa…" sx={{ mt: 0.5 }}
        />
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" variant="contained" disabled={saving} onClick={() => { onSave(text.trim()); setEditing(false); }}>
            Salvar descrição
          </Button>
          <Button size="small" onClick={() => { setText(description ?? ""); setEditing(false); }}>Cancelar</Button>
        </Stack>
      </Box>
    );
  }

  // Sem descrição e sem permissão de edição: não ocupa espaço.
  if (!description && !canEdit) return null;

  return (
    <Box>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
        {description ? (
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", flexGrow: 1 }}>{description}</Typography>
        ) : (
          <Typography variant="body2" color="text.secondary" fontStyle="italic" sx={{ flexGrow: 1 }}>
            Sem descrição.
          </Typography>
        )}
        {canEdit && (
          <IconButton size="small" aria-label="editar descrição" onClick={() => { setText(description ?? ""); setEditing(true); }}>
            <EditIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>
    </Box>
  );
}

/**
 * Título da tarefa, editável no próprio cabeçalho do diálogo (lápis, Salvar e
 * Cancelar) para quem pode editar a tarefa.
 *
 * @param props - Título atual, permissão, callback de salvar e estado de envio.
 * @returns O cabeçalho do diálogo.
 */
function TaskTitle({
  title, canEdit, onSave, saving,
}: {
  title: string;
  canEdit: boolean;
  onSave: (value: string) => void;
  saving: boolean;
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);

  if (editing) {
    return (
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField
            size="small" fullWidth autoFocus label="Título da tarefa"
            value={draft} onChange={(e) => setDraft(e.target.value)}
          />
          <Button
            size="small" variant="contained" disabled={!draft.trim() || saving}
            onClick={() => { onSave(draft.trim()); setEditing(false); }}
          >
            Salvar
          </Button>
          <Button size="small" onClick={() => { setDraft(title); setEditing(false); }}>Cancelar</Button>
        </Stack>
      </DialogTitle>
    );
  }

  return (
    <DialogTitle>
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Box component="span" sx={{ flexGrow: 1 }}>{title}</Box>
        {canEdit && (
          <IconButton size="small" aria-label="editar título da tarefa" onClick={() => { setDraft(title); setEditing(true); }}>
            <EditIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>
    </DialogTitle>
  );
}

/**
 * Um comentário/apontamento da tarefa. Quem pode editar a tarefa pode corrigir
 * o texto e o tempo (horas e minutos) depois de registrado.
 *
 * @param props - Comentário, permissão, estado de envio e callback de salvar.
 * @returns O item da lista.
 */
function TaskCommentItem({
  comment, canEdit, saving, onSave,
}: {
  comment: Comment & { author_name: string | null };
  canEdit: boolean;
  saving: boolean;
  onSave: (body: string, minutes: number) => Promise<unknown>;
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(comment.body);
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState<string | null>(null);

  function startEdit(): void {
    const total = comment.minutes ?? 0;
    setBody(comment.body);
    setHours(String(Math.floor(total / 60)));
    setMinutes(String(total % 60));
    setError(null);
    setEditing(true);
  }

  const h = Number(hours || 0);
  const m = Number(minutes || 0);
  const valid = Number.isInteger(h) && Number.isInteger(m) && h >= 0 && m >= 0 && body.trim() !== "";

  function save(): void {
    setError(null);
    onSave(body.trim(), h * 60 + m)
      .then(() => setEditing(false))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Falha ao salvar o comentário."));
  }

  if (editing) {
    return (
      <ListItem disableGutters sx={{ display: "block" }}>
        <Stack spacing={1}>
          <TextField
            size="small" fullWidth multiline maxRows={4} autoFocus label="Comentário"
            value={body} onChange={(e) => setBody(e.target.value)}
          />
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              size="small" type="number" label="Horas" sx={{ width: 100 }} inputProps={{ min: 0, step: 1 }}
              value={hours} onChange={(e) => setHours(e.target.value)}
            />
            <TextField
              size="small" type="number" label="Minutos" sx={{ width: 100 }} inputProps={{ min: 0, step: 1 }}
              value={minutes} onChange={(e) => setMinutes(e.target.value)}
            />
            <Button size="small" variant="contained" disabled={!valid || saving} onClick={save}>Salvar</Button>
            <Button size="small" disabled={saving} onClick={() => setEditing(false)}>Cancelar</Button>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </ListItem>
    );
  }

  return (
    <ListItem
      disableGutters
      secondaryAction={canEdit ? (
        <IconButton size="small" aria-label="editar comentário" onClick={startEdit}>
          <EditIcon fontSize="small" />
        </IconButton>
      ) : undefined}
    >
      <ListItemText
        primary={comment.body}
        secondary={
          `${comment.author_name ?? "—"} — ${new Date(comment.created_at).toLocaleString("pt-BR")}` +
          ((comment.minutes ?? 0) > 0 ? ` · ${fmtMinutes(comment.minutes)}` : "")
        }
      />
    </ListItem>
  );
}
