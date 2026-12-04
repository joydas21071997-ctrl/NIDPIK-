import React, { useEffect, useState, useRef } from 'react';
import { AdminLayout } from '../AdminLayout';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { auth } from '../../firebase/config';
import {
  saveAuthorToFirestore,
  deleteAuthorFromFirestore,
  fetchAuthorsFromFirestore,
  uploadMediaWithFallback,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import { sanitizeImageSrc } from '../../utils/url';
import type { Author } from '../../types';
import {
  UserCheck,
  Plus,
  Edit,
  Trash2,
  Save,
  X,
  CheckCircle,
  CheckSquare,
  Square,
  AlertCircle,
  Camera,
  Upload,
  Loader2,
  Image as ImageIcon
} from 'lucide-react';

const AVATAR_TONES = [
  'bg-blue-100 text-blue-700 border-blue-200',
  'bg-emerald-100 text-emerald-700 border-emerald-200',
  'bg-violet-100 text-violet-700 border-violet-200',
  'bg-amber-100 text-amber-700 border-amber-200',
  'bg-rose-100 text-rose-700 border-rose-200',
  'bg-cyan-100 text-cyan-700 border-cyan-200'
];

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ED';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function getToneClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export const AdminAuthorsPage: React.FC = () => {
  const { refreshPublicData, authors: appAuthors } = useApp();
  const [authors, setAuthors] = useState<Author[]>(Array.isArray(appAuthors) ? appAuthors : []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAuthor, setEditingAuthor] = useState<Author | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [brokenAvatarIds, setBrokenAvatarIds] = useState<Record<string, boolean>>({});
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoSectionRef = useRef<HTMLDivElement | null>(null);

  const [form, setForm] = useState({
    id: '',
    name: '',
    role: 'Editorial Contributor',
    avatar: '',
    bio: ''
  });

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const loadAuthors = async () => {
    try {
      setLoading(true);
      const [apiRes, cloudRes] = await Promise.all([
        api.authors.getAll().catch(() => null),
        fetchAuthorsFromFirestore().catch(() => [])
      ]);

      const merged = new Map<string, Author>();
      const deletedIds = new Set<string>();

      const seedList = Array.isArray(apiRes) ? apiRes : (Array.isArray(appAuthors) ? appAuthors : []);
      for (const a of seedList) {
        if (!a?.id) continue;
        if (a.status === 'DELETED') {
          deletedIds.add(a.id);
        } else {
          merged.set(a.id, a);
        }
      }

      if (Array.isArray(cloudRes)) {
        for (const ca of cloudRes) {
          if (!ca?.id) continue;
          if (ca.status === 'DELETED') {
            deletedIds.add(ca.id);
            merged.delete(ca.id);
          } else {
            deletedIds.delete(ca.id);
            merged.set(ca.id, { ...(merged.get(ca.id) || {}), ...ca });
          }
        }
      }

      const finalAuthors = Array.from(merged.values()).filter((a) => !deletedIds.has(a.id) && a.status !== 'DELETED');
      setAuthors(finalAuthors);
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to load authors'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAuthors();
  }, []);

  const safeAuthors = Array.isArray(authors) ? authors : [];

  const openCreate = () => {
    setErrorMsg(null);
    setEditingAuthor(null);
    setForm({
      id: '',
      name: '',
      role: 'Editorial Contributor',
      avatar: '',
      bio: ''
    });
    setModalOpen(true);
  };

  const openEdit = (a: Author, focusPhotoSection = false) => {
    setErrorMsg(null);
    setEditingAuthor(a);
    setForm({
      id: a.id || '',
      name: a.name || '',
      role: a.role || 'Editorial Contributor',
      avatar: a.avatar || '',
      bio: a.bio || ''
    });
    setModalOpen(true);
    if (focusPhotoSection) {
      setTimeout(() => {
        photoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingPhoto(true);
    setErrorMsg(null);
    try {
      const uploaded = await uploadMediaWithFallback(file, 'uploads', (f) => api.media.upload(f));
      if (uploaded?.url) {
        setForm((prev) => ({ ...prev, avatar: uploaded.url }));
        setToastMsg('Author photo uploaded — click Save Author to apply');
      }
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Photo upload failed. Please use PNG, JPG, WebP, or GIF.'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    const cleanRole = form.role.trim() || 'Editorial Contributor';
    if (!cleanName) {
      setErrorMsg('Author name is required.');
      return;
    }

    const baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const resolvedId = editingAuthor?.id || form.id.trim() || `${baseSlug || 'author'}-${Date.now().toString(36)}`;
    const payload: Author = {
      id: resolvedId,
      name: cleanName,
      role: cleanRole,
      avatar: form.avatar.trim(),
      bio: form.bio.trim(),
      status: 'ACTIVE'
    };

    setSaving(true);
    setErrorMsg(null);
    try {
      if (auth.currentUser) {
        await saveAuthorToFirestore(payload);
      }

      if (editingAuthor) {
        await api.authors.update(resolvedId, payload).catch((apiErr) => {
          if (!auth.currentUser) throw apiErr;
        });
        setToastMsg('Author updated');
      } else {
        await api.authors.create(payload).catch((apiErr) => {
          if (!auth.currentUser) throw apiErr;
        });
        setToastMsg('Author added');
      }

      setBrokenAvatarIds((prev) => {
        const next = { ...prev };
        delete next[resolvedId];
        return next;
      });
      setModalOpen(false);
      await loadAuthors();
      await refreshPublicData();
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Error saving author'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (a: Author) => {
    setErrorMsg(null);
    try {
      if (auth.currentUser) {
        await deleteAuthorFromFirestore(a.id, a.name);
      }
      await api.authors.delete(a.id).catch((apiErr) => {
        if (!auth.currentUser) throw apiErr;
      });

      setPendingDeleteId(null);
      setSelectedIds((prev) => prev.filter((id) => id !== a.id));
      setToastMsg(`${a.name} removed`);
      await loadAuthors();
      await refreshPublicData();
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to delete author'));
      setPendingDeleteId(null);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    setErrorMsg(null);
    try {
      for (const id of selectedIds) {
        const match = safeAuthors.find((a) => a.id === id);
        if (auth.currentUser) {
          await deleteAuthorFromFirestore(id, match?.name);
        }
        await api.authors.delete(id).catch((apiErr) => {
          if (!auth.currentUser) throw apiErr;
        });
      }
      setToastMsg(`${selectedIds.length} authors removed`);
      setSelectedIds([]);
      setConfirmBulkDelete(false);
      await loadAuthors();
      await refreshPublicData();
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Bulk delete failed'));
      setConfirmBulkDelete(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    const allIds = safeAuthors.map((a) => a.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds([]);
      setConfirmBulkDelete(false);
    } else {
      setSelectedIds(allIds);
    }
  };

  const modalAvatarPreview = sanitizeImageSrc(form.avatar, '');

  return (
    <AdminLayout
      title="Editorial Team &amp; Authors"
      subtitle="Add new author names, edit or remove default writers, and upload author photos anytime"
      actions={
        <button
          onClick={openCreate}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Author</span>
        </button>
      }
    >
      <div className="space-y-4">
        {errorMsg && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </span>
            <button onClick={() => setErrorMsg(null)} className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {toastMsg && (
          <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}

        {safeAuthors.length > 0 && (
          <div className="bg-white px-4 py-3 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                {safeAuthors.every((a) => selectedIds.includes(a.id)) ? (
                  <>
                    <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                    <span>Deselect All</span>
                  </>
                ) : (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Select All ({safeAuthors.length})</span>
                  </>
                )}
              </button>
              {selectedIds.length > 0 && (
                <span className="font-bold text-blue-700">{selectedIds.length} selected</span>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                {confirmBulkDelete ? (
                  <>
                    <button
                      type="button"
                      disabled={bulkDeleting}
                      onClick={handleBulkDelete}
                      className="px-3 py-1.5 bg-rose-600 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {bulkDeleting ? 'Deleting...' : `Confirm Delete (${selectedIds.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(false)}
                      className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 font-semibold rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(true)}
                    className="px-3 py-1.5 bg-rose-600 text-white font-bold rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Selected</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {loading && safeAuthors.length === 0 ? (
          <div className="py-24 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
            Loading authors...
          </div>
        ) : safeAuthors.length === 0 ? (
          <div className="py-20 text-center space-y-3 bg-white rounded-2xl border border-slate-200 px-4">
            <UserCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-800">No authors added yet</p>
              <p className="text-xs text-slate-500">Add an author name now — you can upload their photo later anytime.</p>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Author</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {safeAuthors.map((a) => {
              const isSelected = selectedIds.includes(a.id);
              const safeAvatar = brokenAvatarIds[a.id] ? '' : sanitizeImageSrc(a.avatar, '');
              const initials = getInitials(a.name);
              const toneClass = getToneClass(a.id || a.name);

              return (
                <div
                  key={a.id}
                  className={`bg-white p-5 rounded-2xl border shadow-2xs space-y-4 flex flex-col justify-between transition-all ${
                    isSelected ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        {safeAvatar ? (
                          <div className="w-12 h-12 rounded-full overflow-hidden shrink-0 border border-slate-200 bg-slate-100">
                            <img
                              src={safeAvatar}
                              alt={a.name}
                              className="w-full h-full object-cover"
                              onError={() =>
                                setBrokenAvatarIds((prev) => ({ ...prev, [a.id]: true }))
                              }
                            />
                          </div>
                        ) : (
                          <div
                            className={`w-12 h-12 rounded-full shrink-0 border flex items-center justify-center font-extrabold text-sm ${toneClass}`}
                          >
                            {initials}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="font-extrabold text-sm text-slate-900 truncate">{a.name}</h3>
                          <span className="text-[11px] font-semibold text-blue-600 block truncate">{a.role}</span>
                          {!safeAvatar && (
                            <span className="text-[10px] text-slate-400 font-medium block">No photo yet</span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleSelect(a.id)}
                        className="text-slate-400 hover:text-blue-600 cursor-pointer shrink-0 p-1"
                        title="Select author"
                      >
                        {isSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-3">
                      {a.bio || 'No bio added yet. Edit this author anytime to add credentials or background.'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs">
                    <button
                      type="button"
                      onClick={() => openEdit(a, true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 font-semibold text-[11px] transition-colors cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{safeAvatar ? 'Change Photo' : 'Add Photo'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(a, false)}
                        className="p-1.5 hover:bg-blue-50 text-slate-500 hover:text-blue-600 rounded-lg transition-colors cursor-pointer"
                        title="Edit author"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      {pendingDeleteId === a.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDelete(a)}
                            className="px-2 py-1 bg-rose-600 text-white text-[10px] font-bold rounded-lg cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="px-2 py-1 bg-slate-100 text-slate-600 text-[10px] font-semibold rounded-lg cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(a.id)}
                          className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                          title="Delete author"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ADD / EDIT AUTHOR MODAL */}
        {modalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl p-6 space-y-4 my-auto">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    {editingAuthor ? 'Edit Author Profile' : 'Add New Author'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Add the author&apos;s name first — profile photo is completely optional and can be uploaded later.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSave} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Author Name *</label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g. Joy Das"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Designation / Role *</label>
                    <input
                      type="text"
                      required
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value })}
                      placeholder="e.g. Senior Editor"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                    />
                  </div>
                </div>

                {/* OPTIONAL PHOTO SECTION */}
                <div
                  ref={photoSectionRef}
                  className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                        <span>Author Photo (Optional)</span>
                      </span>
                      <span className="text-[11px] text-slate-500 block">
                        Upload a portrait now or leave blank and add one later.
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {modalAvatarPreview ? (
                      <div className="w-14 h-14 rounded-full overflow-hidden border border-slate-200 bg-white shrink-0">
                        <img src={modalAvatarPreview} alt="Preview" className="w-full h-full object-cover" />
                      </div>
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-blue-100 text-blue-700 border border-blue-200 flex items-center justify-center font-extrabold text-sm shrink-0">
                        {getInitials(form.name)}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={uploadingPhoto}
                        onClick={() => photoInputRef.current?.click()}
                        className="px-3 py-2 bg-white hover:bg-blue-50 border border-slate-200 text-slate-700 hover:text-blue-700 font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {uploadingPhoto ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>{uploadingPhoto ? 'Uploading...' : (modalAvatarPreview ? 'Replace Photo' : 'Upload Photo')}</span>
                      </button>

                      {form.avatar.trim() && (
                        <button
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, avatar: '' }))}
                          className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl cursor-pointer"
                        >
                          Remove Photo
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                      Or paste an Image URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={form.avatar}
                      onChange={(e) => setForm({ ...form, avatar: e.target.value })}
                      placeholder="https://..."
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Author Bio (Optional)</label>
                  <textarea
                    rows={3}
                    value={form.bio}
                    onChange={(e) => setForm({ ...form, bio: e.target.value })}
                    placeholder="Editorial background, areas of expertise..."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || uploadingPhoto}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Saving...' : 'Save Author'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
