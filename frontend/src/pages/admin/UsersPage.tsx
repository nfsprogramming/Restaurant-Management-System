import { useState } from 'react';
import { errorMessage } from '../../api/client';
import { createUser, deleteUser, listUsers, updateUser } from '../../api/users';
import { ROLES } from '../../api/types';
import type { Role, User } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { useDebounced } from '../../hooks/useDebounced';
import { Badge, PageHeader, Panel } from '../../components/ui/Cards';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { SearchInput, SelectField, TextField } from '../../components/ui/Fields';
import { ConfirmDialog, Modal } from '../../components/ui/Overlays';
import { IconEdit, IconPlus, IconRefresh, IconTrash, IconUser } from '../../components/ui/Icons';

const PAGE_SIZE = 10;

type RoleFilter = Role | 'ALL';
type SortField = 'id' | 'username' | 'role';

function roleTone(role: Role): 'red' | 'orange' | 'slate' {
  if (role === 'ADMIN') return 'red';
  if (role === 'STAFF') return 'orange';
  return 'slate';
}

interface CreateForm {
  username: string;
  password: string;
  role: Role;
}

interface EditForm {
  role: Role | '';
  password: string;
}

export default function UsersPage() {
  const toast = useToast();
  const { user: currentUser } = useAuth();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 300);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [sort, setSort] = useState<SortField>('id');

  const users = useAsync(
    () =>
      listUsers({
        page,
        limit: PAGE_SIZE,
        search: debouncedSearch.trim() || undefined,
        role: roleFilter === 'ALL' ? undefined : roleFilter,
        sort,
        order: 'asc',
      }),
    true,
    [page, debouncedSearch, roleFilter, sort],
  );
  /* oxlint-enable react/set-state-in-effect */

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>({ username: '', password: '', role: 'STAFF' });
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState<User | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({ role: '', password: '' });
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<User | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = users.data?.items ?? [];
  const total = users.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const openCreate = () => {
    setCreateForm({ username: '', password: '', role: 'STAFF' });
    setCreateError(null);
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    const username = createForm.username.trim();
    if (username.length < 3) return setCreateError('Username must be at least 3 characters.');
    if (createForm.password.length < 8) return setCreateError('Password must be at least 8 characters.');
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createUser({ username, password: createForm.password, role: createForm.role });
      toast.success(`User ${created.username} created as ${created.role}`);
      setCreateOpen(false);
      users.refetch();
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (target: User) => {
    setEditing(target);
    setEditForm({ role: '', password: '' });
    setEditError(null);
  };

  const submitEdit = async () => {
    if (!editing) return;
    const patch: { role?: Role; password?: string } = {};
    if (editForm.role !== '' && editForm.role !== editing.role) patch.role = editForm.role;
    if (editForm.password) patch.password = editForm.password;
    if (Object.keys(patch).length === 0) {
      setEditing(null);
      return;
    }
    if (editForm.password && editForm.password.length < 8) {
      return setEditError('New password must be at least 8 characters.');
    }
    setSaving(true);
    setEditError(null);
    try {
      const updated = await updateUser(editing.id, patch);
      toast.success(`${updated.username} updated`);
      setEditing(null);
      users.refetch();
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const submitDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteUser(pendingDelete.id);
      toast.success(`User ${pendingDelete.username} deleted`);
      setPendingDelete(null);
      users.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  if (users.loading) return <LoadingBlock label="Loading users…" />;
  if (users.error) return <ErrorState error={users.error} onRetry={users.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Users & roles"
        actions={
          <>
            <Button variant="secondary" onClick={users.refetch}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            <Button variant="primary" onClick={openCreate}>
              <IconPlus width={16} height={16} />
              New user
            </Button>
          </>
        }
      />

      <Panel
        title="Accounts"
        subtitle={`${total} user${total === 1 ? '' : 's'}`}
      >
        <div className="toolbar" style={{ marginBottom: 'var(--space-16)' }}>
          <div className="field" style={{ minWidth: 220, flex: '1 1 220px' }}>
            <label className="field__label" htmlFor="users-search">
              Search
            </label>
            <SearchInput
              id="users-search"
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Search username…"
              label="Search users"
            />
          </div>
          <SelectField
            label="Role"
            name="roleFilter"
            value={roleFilter}
            onChange={(event) => {
              setRoleFilter(event.target.value as RoleFilter);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All roles' },
              ...ROLES.map((role) => ({ value: role, label: role })),
            ]}
          />
          <SelectField
            label="Sort by"
            name="sort"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as SortField);
              setPage(1);
            }}
            options={[
              { value: 'id', label: 'Id' },
              { value: 'username', label: 'Username' },
              { value: 'role', label: 'Role' },
            ]}
          />
        </div>

        {items.length === 0 ? (
          <StateBlock
            icon={<IconUser width={26} height={26} />}
            title={search || roleFilter !== 'ALL' ? 'No users match the filters' : 'No users yet'}
            description={
              search || roleFilter !== 'ALL'
                ? 'Try a different search or clear the role filter.'
                : 'Create the first account to get started.'
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="num">Id</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((rowUser) => (
                  <tr key={rowUser.id}>
                    <td className="num">{rowUser.id}</td>
                    <td>
                      <strong>{rowUser.username}</strong>
                      {currentUser?.id === rowUser.id && <span className="text-meta"> · you</span>}
                    </td>
                    <td>
                      <Badge tone={roleTone(rowUser.role)}>{rowUser.role}</Badge>
                    </td>
                    <td className="num">
                      <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(rowUser)}>
                          <IconEdit width={14} height={14} /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="btn-delete"
                          disabled={currentUser?.id === rowUser.id}
                          onClick={() => setPendingDelete(rowUser)}
                        >
                          <IconTrash width={14} height={14} /> Delete
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="row-between" style={{ marginTop: 'var(--space-16)' }}>
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span className="text-meta">
              Page {page} / {totalPages}
            </span>
            <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        )}
      </Panel>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create user"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitCreate()} loading={creating}>
              Create
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 'var(--space-16)' }}>
          {createError && (
            <div className="auth-error" role="alert">
              {createError}
            </div>
          )}
          <TextField
            label="Username"
            name="newUsername"
            value={createForm.username}
            autoComplete="off"
            onChange={(event) => setCreateForm((f) => ({ ...f, username: event.target.value }))}
            hint="3–64 characters — letters, digits and . _ - @"
          />
          <TextField
            label="Password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            value={createForm.password}
            onChange={(event) => setCreateForm((f) => ({ ...f, password: event.target.value }))}
            hint="At least 8 characters"
          />
          <SelectField
            label="Role"
            name="newRole"
            value={createForm.role}
            onChange={(event) => setCreateForm((f) => ({ ...f, role: event.target.value as Role }))}
            options={ROLES.map((role) => ({ value: role, label: role }))}
          />
        </div>
      </Modal>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.username}` : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitEdit()} loading={saving}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 'var(--space-16)' }}>
          {editError && (
            <div className="auth-error" role="alert">
              {editError}
            </div>
          )}
          <SelectField
            label="Role"
            name="editRole"
            value={editForm.role === '' ? editing?.role ?? '' : editForm.role}
            onChange={(event) => setEditForm((f) => ({ ...f, role: event.target.value as Role }))}
            disabled={editing !== null && currentUser?.id === editing.id}
            hint={
              editing !== null && currentUser?.id === editing.id
                ? 'You cannot change your own role.'
                : undefined
            }
            options={ROLES.map((role) => ({ value: role, label: role }))}
          />
          <TextField
            label="New password"
            name="editPassword"
            type="password"
            autoComplete="new-password"
            value={editForm.password}
            onChange={(event) => setEditForm((f) => ({ ...f, password: event.target.value }))}
            hint="Leave blank to keep the current password"
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Delete user ${pendingDelete?.username ?? ''}?`}
        message="This account will be permanently removed and signed out immediately."
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={() => void submitDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
