import { useMemo, useState } from 'react';
import { listCategories } from '../../api/categories';
import { errorMessage } from '../../api/client';
import { createMenu, deleteMenu, listMenu, updateMenu } from '../../api/menu';
import type { MenuItem } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { useDebounced } from '../../hooks/useDebounced';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Badge, PageHeader, Panel } from '../../components/ui/Cards';
import { SearchInput, SelectField, Tabs, TextField } from '../../components/ui/Fields';
import { IconEdit, IconMenuBook, IconPlus, IconRefresh, IconTrash } from '../../components/ui/Icons';
import { ConfirmDialog, Modal } from '../../components/ui/Overlays';
import { formatINR } from '../../utils/currency';

interface FormState {
  name: string;
  category: string;
  price: string;
  available: boolean;
}

const EMPTY_FORM: FormState = { name: '', category: '', price: '', available: true };

export default function MenuPage() {
  const { hasRole } = useAuth();
  const canManage = hasRole('ADMIN');
  const toast = useToast();

  const menu = useAsync(() => listMenu());
  const categoriesQuery = useAsync(() => listCategories());

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 200);
  const [category, setCategory] = useState('ALL');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = useMemo(() => menu.data ?? [], [menu.data]);

  const categories = useMemo(() => {
    if (categoriesQuery.data && categoriesQuery.data.length > 0) {
      return categoriesQuery.data;
    }
    return [...new Set(items.map((item) => item.category))].sort();
  }, [categoriesQuery.data, items]);

  const filtered = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    return items
      .filter((item) => category === 'ALL' || item.category === category)
      .filter((item) => !query || item.name.toLowerCase().includes(query));
  }, [items, category, debouncedSearch]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (item: MenuItem) => {
    setEditing(item);
    setForm({ name: item.name, category: item.category, price: String(item.price), available: item.available });
    setFormError(null);
    setEditorOpen(true);
  };

  const save = async () => {
    const price = Number(form.price);
    if (!form.name.trim()) return setFormError('Name is required.');
    if (!form.category.trim()) return setFormError('Category is required.');
    if (!Number.isFinite(price) || price < 0) return setFormError('Enter a valid price.');

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await updateMenu(editing.id, {
          name: form.name.trim(),
          category: form.category.trim(),
          price,
          available: form.available,
        });
        toast.success(`${form.name.trim()} updated`);
      } else {
        await createMenu({
          name: form.name.trim(),
          category: form.category.trim(),
          price,
          available: form.available,
        });
        toast.success(`${form.name.trim()} added to the menu`);
      }
      setEditorOpen(false);
      menu.refetch();
      categoriesQuery.refetch();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteMenu(pendingDelete.id);
      toast.success(`${pendingDelete.name} removed`);
      setPendingDelete(null);
      menu.refetch();
      categoriesQuery.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const toggleAvailability = async (item: MenuItem) => {
    if (!canManage) return;
    try {
      await updateMenu(item.id, { available: !item.available });
      toast.success(`${item.name} is now ${!item.available ? 'available' : 'unavailable'}`);
      menu.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (menu.loading) return <LoadingBlock label="Loading menu…" />;
  if (menu.error) return <ErrorState error={menu.error} onRetry={menu.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Menu management"
        subtitle={`${items.length} items`}
        actions={
          <>
            <Button variant="secondary" onClick={() => { menu.refetch(); categoriesQuery.refetch(); }}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            {canManage && (
              <Button variant="primary" onClick={openCreate}>
                <IconPlus width={16} height={16} />
                Add item
              </Button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <Tabs
          ariaLabel="Filter menu by category"
          items={[
            { id: 'ALL', label: 'All', count: items.length },
            ...categories.map((value) => ({
              id: value,
              label: value,
              count: items.filter((item) => item.category === value).length,
            })),
          ]}
          active={category}
          onChange={setCategory}
        />
        <div className="toolbar__spacer" />
        <SearchInput value={search} onChange={setSearch} placeholder="Search dishes…" label="Search menu" />
      </div>

      {filtered.length === 0 ? (
        <Panel>
          <StateBlock
            icon={<IconMenuBook width={26} height={26} />}
            title={search ? 'Nothing matches your search' : 'Menu is empty'}
            description={search ? 'Try a different name or clear the filters.' : 'Add the first dish to get started.'}
            action={
              !search && canManage && (
                <Button variant="primary" onClick={openCreate}>
                  <IconPlus width={16} height={16} />
                  Add item
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th className="num">Price</th>
                <th>Availability</th>
                {canManage && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td>
                    <strong>{item.name}</strong>
                  </td>
                  <td>{item.category}</td>
                  <td className="num">{formatINR(item.price)}</td>
                  <td>
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => void toggleAvailability(item)}
                        title="Toggle availability"
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                      >
                        <Badge tone={item.available ? 'green' : 'slate'}>
                          {item.available ? 'Available' : 'Unavailable'}
                        </Badge>
                      </button>
                    ) : (
                      <Badge tone={item.available ? 'green' : 'slate'}>
                        {item.available ? 'Available' : 'Unavailable'}
                      </Badge>
                    )}
                  </td>
                  {canManage && (
                    <td className="num">
                      <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(item)}>
                          <IconEdit width={14} height={14} /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="btn-delete" onClick={() => setPendingDelete(item)}>
                          <IconTrash width={14} height={14} /> Delete
                        </Button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canManage && (
        <>
          <Modal
            open={editorOpen}
            onClose={() => setEditorOpen(false)}
            title={editing ? `Edit ${editing.name}` : 'Add menu item'}
            footer={
              <>
                <Button variant="ghost" onClick={() => setEditorOpen(false)} disabled={saving}>
                  Cancel
                </Button>
                <Button variant="primary" onClick={() => void save()} loading={saving}>
                  {editing ? 'Save changes' : 'Add item'}
                </Button>
              </>
            }
          >
            <div className="stack" style={{ gap: 'var(--space-16)' }}>
              {formError && (
                <div className="auth-error" role="alert">
                  {formError}
                </div>
              )}
              <TextField
                label="Name"
                value={form.name}
                onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
                placeholder="e.g. Paneer Tikka"
              />
              <SelectField
                label="Category"
                name="category"
                value={categories.includes(form.category) ? form.category : '__custom__'}
                onChange={(event) => {
                  const val = event.target.value;
                  if (val === '__custom__') setForm((f) => ({ ...f, category: '' }));
                  else setForm((f) => ({ ...f, category: val }));
                }}
                options={[
                  ...categories.map((value) => ({ value, label: value })),
                  { value: '__custom__', label: '+ New category…' },
                ]}
              />
              {!categories.includes(form.category) && (
                <TextField
                  label="New category name"
                  value={form.category}
                  onChange={(event) => setForm((f) => ({ ...f, category: event.target.value }))}
                  placeholder="e.g. Desserts"
                />
              )}
              <TextField
                label="Price (₹)"
                name="price"
                type="number"
                min={0}
                step="0.01"
                value={form.price}
                onChange={(event) => setForm((f) => ({ ...f, price: event.target.value }))}
                placeholder="0.00"
              />
              <label className="switch">
                <input
                  type="checkbox"
                  checked={form.available}
                  onChange={(event) => setForm((f) => ({ ...f, available: event.target.checked }))}
                />
                <span className="switch__track" aria-hidden="true">
                  <span className="switch__thumb" />
                </span>
                <span>Available for ordering</span>
              </label>
            </div>
          </Modal>

          <ConfirmDialog
            open={pendingDelete !== null}
            title="Delete menu item?"
            message={`“${pendingDelete?.name}” will be permanently removed from the menu.`}
            confirmLabel="Delete"
            danger
            loading={deleting}
            onConfirm={() => void remove()}
            onCancel={() => setPendingDelete(null)}
          />
        </>
      )}
    </div>
  );
}
