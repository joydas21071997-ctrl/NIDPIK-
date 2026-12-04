import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../AdminLayout';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { auth } from '../../firebase/config';
import {
  ROOT_OWNER_EMAIL,
  DEFAULT_PERMISSIONS_BY_ROLE,
  emailToDocId,
  normalizePermissions,
  saveTeamMemberToFirestore,
  deleteTeamMemberFromFirestore,
  fetchTeamMembersFromFirestore,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import type { TeamMember, TeamPermissions, TeamRole } from '../../types';
import {
  Users,
  Plus,
  Shield,
  Trash2,
  CheckCircle,
  AlertCircle,
  X,
  Mail,
  Edit,
  Save,
  Lock,
  CheckSquare,
  Square
} from 'lucide-react';

const PERMISSION_OPTIONS: Array<{
  key: keyof TeamPermissions;
  label: string;
  description: string;
}> = [
  {
    key: 'manageArticles',
    label: 'Articles & Publishing',
    description: 'Write, edit, draft, schedule, and publish blog articles'
  },
  {
    key: 'deleteArticles',
    label: 'Delete Articles',
    description: 'Permanently delete articles from library or queues'
  },
  {
    key: 'manageMedia',
    label: 'Media Library',
    description: 'Upload and remove images in Cloud Storage & Media Library'
  },
  {
    key: 'manageCategories',
    label: 'Categories',
    description: 'Add, rename, or remove blog categories'
  },
  {
    key: 'manageAuthors',
    label: 'Authors Management',
    description: 'Add, edit, delete author names and upload author photos'
  },
  {
    key: 'viewAnalytics',
    label: 'Analytics & Subscribers',
    description: 'View traffic insights and newsletter subscriber lists'
  },
  {
    key: 'manageSettings',
    label: 'Site Settings',
    description: 'Modify site branding, logo, disclosures, and SEO settings'
  },
  {
    key: 'manageTeam',
    label: 'Team & Permissions',
    description: 'Invite admin/editor emails and change team member access'
  }
];

function summarizePermissions(perms: TeamPermissions): string[] {
  return PERMISSION_OPTIONS.filter((opt) => perms[opt.key]).map((opt) => opt.label);
}

export const AdminUsersPage: React.FC = () => {
  const { adminUser } = useApp();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [form, setForm] = useState<{
    name: string;
    email: string;
    role: TeamRole;
    status: 'active' | 'disabled';
    permissions: TeamPermissions;
  }>({
    name: '',
    email: '',
    role: 'EDITOR',
    status: 'active',
    permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.EDITOR }
  });

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const loadMembers = async () => {
    try {
      setLoading(true);
      const [apiUsers, cloudMembers] = await Promise.all([
        api.users.getAll().catch(() => []),
        fetchTeamMembersFromFirestore().catch(() => [])
      ]);

      const byEmail = new Map<string, TeamMember>();

      const pushEntry = (raw: any) => {
        const email = String(raw?.email || '').trim().toLowerCase();
        if (!email) return;
        const role: TeamRole = raw?.role === 'OWNER' || raw?.role === 'ADMIN' ? raw.role : 'EDITOR';
        const existing = byEmail.get(email);
        byEmail.set(email, {
          id: raw?.id || emailToDocId(email),
          email,
          name: String(raw?.name || existing?.name || email.split('@')[0] || 'Team Member'),
          role,
          status: raw?.status === 'disabled' ? 'disabled' : 'active',
          permissions: normalizePermissions(role, raw?.permissions || existing?.permissions),
          addedBy: raw?.addedBy || existing?.addedBy,
          createdAt: raw?.createdAt || existing?.createdAt,
          updatedAt: raw?.updatedAt || existing?.updatedAt,
          lastLogin: raw?.lastLogin ?? existing?.lastLogin ?? null
        });
      };

      if (Array.isArray(apiUsers)) {
        apiUsers.forEach(pushEntry);
      }
      if (Array.isArray(cloudMembers)) {
        cloudMembers.forEach(pushEntry);
      }

      // Guarantee Primary Owner entry is always visible
      const rootEmail = ROOT_OWNER_EMAIL.toLowerCase();
      byEmail.set(rootEmail, {
        id: emailToDocId(rootEmail),
        email: rootEmail,
        name: byEmail.get(rootEmail)?.name || 'Primary Admin (Owner)',
        role: 'OWNER',
        status: 'active',
        permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER },
        lastLogin: byEmail.get(rootEmail)?.lastLogin ?? null
      });

      const sorted = Array.from(byEmail.values()).sort((a, b) => {
        if (a.email === rootEmail) return -1;
        if (b.email === rootEmail) return 1;
        const rank: Record<TeamRole, number> = { OWNER: 0, ADMIN: 1, EDITOR: 2 };
        return (rank[a.role] ?? 3) - (rank[b.role] ?? 3);
      });

      setMembers(sorted);
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to load team members'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMembers();
  }, [adminUser]);

  const openCreateModal = () => {
    setErrorMsg(null);
    setEditingMember(null);
    setForm({
      name: '',
      email: '',
      role: 'EDITOR',
      status: 'active',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.EDITOR }
    });
    setModalOpen(true);
  };

  const openEditModal = (member: TeamMember) => {
    setErrorMsg(null);
    setEditingMember(member);
    setForm({
      name: member.name,
      email: member.email,
      role: member.role,
      status: member.status,
      permissions: normalizePermissions(member.role, member.permissions)
    });
    setModalOpen(true);
  };

  const handleRolePresetChange = (nextRole: TeamRole) => {
    setForm((prev) => ({
      ...prev,
      role: nextRole,
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE[nextRole] }
    }));
  };

  const togglePermission = (key: keyof TeamPermissions) => {
    setForm((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [key]: !prev.permissions[key]
      }
    }));
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = form.email.trim().toLowerCase();
    const cleanName = form.name.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMsg('Please enter a valid Google email address.');
      return;
    }
    if (!cleanName) {
      setErrorMsg('Please enter the team member’s name.');
      return;
    }

    const memberPayload: TeamMember = {
      id: emailToDocId(cleanEmail),
      email: cleanEmail,
      name: cleanName,
      role: form.role,
      status: cleanEmail === ROOT_OWNER_EMAIL ? 'active' : form.status,
      permissions: normalizePermissions(form.role, form.permissions),
      addedBy: adminUser?.email || ROOT_OWNER_EMAIL,
      createdAt: editingMember?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastLogin: editingMember?.lastLogin ?? null
    };

    setSaving(true);
    setErrorMsg(null);
    try {
      if (auth.currentUser) {
        await saveTeamMemberToFirestore(memberPayload);
      }

      if (editingMember) {
        await api.users.update(memberPayload.id, {
          name: memberPayload.name,
          role: memberPayload.role,
          status: memberPayload.status,
          permissions: memberPayload.permissions
        }).catch((apiErr) => {
          if (!auth.currentUser) throw apiErr;
        });
        setToastMsg(`Permissions updated for ${cleanEmail}`);
      } else {
        await api.users.create({
          name: memberPayload.name,
          email: memberPayload.email,
          role: memberPayload.role,
          status: memberPayload.status,
          permissions: memberPayload.permissions
        }).catch((apiErr) => {
          if (!auth.currentUser) throw apiErr;
        });
        setToastMsg(`${cleanEmail} added to team`);
      }

      setModalOpen(false);
      await loadMembers();
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to save team member'));
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (member: TeamMember) => {
    if (member.email === ROOT_OWNER_EMAIL || member.email === adminUser?.email?.toLowerCase()) {
      return;
    }
    const nextStatus = member.status === 'active' ? 'disabled' : 'active';
    setErrorMsg(null);
    try {
      const updatedMember: TeamMember = {
        ...member,
        status: nextStatus,
        updatedAt: new Date().toISOString()
      };
      if (auth.currentUser) {
        await saveTeamMemberToFirestore(updatedMember);
      }
      await api.users.updateStatus(member.id, nextStatus).catch((apiErr) => {
        if (!auth.currentUser) throw apiErr;
      });
      setMembers((prev) => prev.map((m) => (m.id === member.id ? updatedMember : m)));
      setToastMsg(`${member.name} marked as ${nextStatus}`);
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to update status'));
    }
  };

  const handleDelete = async (member: TeamMember) => {
    if (member.email === ROOT_OWNER_EMAIL) {
      setErrorMsg('The Primary Owner account cannot be deleted.');
      return;
    }
    if (member.email === adminUser?.email?.toLowerCase()) {
      setErrorMsg('You cannot delete your own active session account.');
      return;
    }

    setErrorMsg(null);
    try {
      if (auth.currentUser) {
        await deleteTeamMemberFromFirestore(member.id);
      }
      await api.users.delete(member.id).catch((apiErr) => {
        if (!auth.currentUser) throw apiErr;
      });
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      setConfirmDeleteId(null);
      setToastMsg(`${member.email} removed from team`);
    } catch (err: any) {
      setErrorMsg(formatFirestoreErrorForUser(err, 'Failed to remove team member'));
    }
  };

  return (
    <AdminLayout
      title="Team, Admins &amp; Permissions"
      subtitle="Authorize admin and editor emails and control which sections each team member can access"
      actions={
        <button
          onClick={openCreateModal}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Editor / Admin</span>
        </button>
      }
    >
      <div className="space-y-4">
        {toastMsg && (
          <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </span>
            <button onClick={() => setErrorMsg(null)} className="text-rose-500 hover:text-rose-700 font-bold cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-blue-900">
          <Shield className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">How Team Sign-In Works</p>
            <p className="text-blue-800/90 leading-relaxed">
              Add an Editor or Admin email below and choose their permissions. When they visit the Admin Login page and click{' '}
              <strong>Sign in with Google</strong> using that exact Gmail / Google Workspace address, they are automatically granted access based on the permissions you configured.
            </p>
          </div>
        </div>

        {/* LIST */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {loading && members.length === 0 ? (
            <div className="py-24 text-center text-xs text-slate-400">Loading team accounts...</div>
          ) : (
            <>
              {/* DESKTOP TABLE */}
              <div className="hidden md:block overflow-x-auto w-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-5">Member</th>
                      <th className="py-3 px-5">Role</th>
                      <th className="py-3 px-5">Permissions</th>
                      <th className="py-3 px-5">Status</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {members.map((m) => {
                      const isRootOwner = m.email === ROOT_OWNER_EMAIL;
                      const isCurrent = m.email === adminUser?.email?.toLowerCase();
                      const enabledPerms = summarizePermissions(m.permissions);
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/70">
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center font-bold text-slate-700 uppercase shrink-0">
                                {m.name.slice(0, 2)}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-900 truncate">{m.name}</span>
                                  {isRootOwner && (
                                    <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold shrink-0 inline-flex items-center gap-1">
                                      <Lock className="w-2.5 h-2.5" />
                                      Primary Owner
                                    </span>
                                  )}
                                  {isCurrent && !isRootOwner && (
                                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-bold shrink-0">You</span>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-500 font-mono block truncate">{m.email}</span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-5 whitespace-nowrap">
                            <span
                              className={`text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase tracking-wider ${
                                m.role === 'OWNER'
                                  ? 'bg-amber-100 text-amber-800'
                                  : m.role === 'ADMIN'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {m.role}
                            </span>
                          </td>

                          <td className="py-3.5 px-5">
                            <div className="flex flex-wrap gap-1 max-w-sm">
                              {m.role === 'OWNER' ? (
                                <span className="text-[11px] font-semibold text-slate-600">Full Access (All Permissions)</span>
                              ) : enabledPerms.length === 0 ? (
                                <span className="text-[11px] text-rose-600 font-semibold">No sections granted</span>
                              ) : (
                                enabledPerms.map((label) => (
                                  <span
                                    key={label}
                                    className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold border border-slate-200"
                                  >
                                    {label}
                                  </span>
                                ))
                              )}
                            </div>
                          </td>

                          <td className="py-3.5 px-5 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={isRootOwner || isCurrent}
                              onClick={() => handleStatusToggle(m)}
                              className={`text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase ${
                                m.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              } ${isRootOwner || isCurrent ? 'cursor-default opacity-80' : 'cursor-pointer hover:opacity-80'}`}
                            >
                              {m.status}
                            </button>
                          </td>

                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            {isRootOwner ? (
                              <span className="text-[11px] text-slate-400 font-medium">Protected</span>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(m)}
                                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 rounded-lg font-semibold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Permissions</span>
                                </button>
                                {!isCurrent && (
                                  confirmDeleteId === m.id ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleDelete(m)}
                                        className="px-2 py-1 bg-rose-600 text-white text-[11px] font-bold rounded-lg hover:bg-rose-500 cursor-pointer"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="px-2 py-1 bg-slate-100 text-slate-600 text-[11px] font-semibold rounded-lg cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(m.id)}
                                      className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                                      title="Remove team member"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* MOBILE CARDS */}
              <div className="md:hidden divide-y divide-slate-100">
                {members.map((m) => {
                  const isRootOwner = m.email === ROOT_OWNER_EMAIL;
                  const isCurrent = m.email === adminUser?.email?.toLowerCase();
                  const enabledPerms = summarizePermissions(m.permissions);
                  return (
                    <div key={m.id} className="p-4 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900">{m.name}</span>
                            {isRootOwner && (
                              <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold">
                                Primary Owner
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 font-mono break-all block">{m.email}</span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase shrink-0 ${
                            m.role === 'OWNER'
                              ? 'bg-amber-100 text-amber-800'
                              : m.role === 'ADMIN'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {m.role}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {m.role === 'OWNER' ? (
                          <span className="text-[11px] text-slate-600 font-semibold">Full Access</span>
                        ) : (
                          enabledPerms.map((label) => (
                            <span key={label} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                              {label}
                            </span>
                          ))
                        )}
                      </div>

                      {!isRootOwner && (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            disabled={isCurrent}
                            onClick={() => handleStatusToggle(m)}
                            className={`text-[10px] font-bold px-2 py-1 rounded uppercase ${
                              m.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {m.status}
                          </button>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(m)}
                              className="px-2.5 py-1 bg-slate-100 text-slate-700 font-semibold rounded-lg text-[11px]"
                            >
                              Edit Permissions
                            </button>
                            {!isCurrent && (
                              confirmDeleteId === m.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleDelete(m)}
                                  className="px-2.5 py-1 bg-rose-600 text-white font-bold rounded-lg text-[11px]"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(m.id)}
                                  className="p-1.5 text-rose-600 bg-rose-50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* ADD / EDIT TEAM MEMBER MODAL */}
        {modalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="w-full max-w-xl bg-white rounded-3xl shadow-2xl p-6 space-y-4 my-auto">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    {editingMember ? 'Edit Member Role & Permissions' : 'Add Editor / Admin Email'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    No password needed — invited members log in via Google Sign-In with this email.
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

              <form onSubmit={handleSaveMember} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g. Ananya Das"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Google Email Address *</label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        disabled={Boolean(editingMember)}
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="editor@gmail.com"
                        className="w-full pl-9 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium disabled:opacity-65"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Role Preset</label>
                    <select
                      value={form.role}
                      onChange={(e) => handleRolePresetChange(e.target.value as TeamRole)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                    >
                      <option value="EDITOR">EDITOR (Content writer / editor)</option>
                      <option value="ADMIN">ADMIN (Full content &amp; settings)</option>
                      <option value="OWNER">OWNER (Superadmin &amp; team control)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">Account Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'disabled' })}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                    >
                      <option value="active">Active (Can Sign In)</option>
                      <option value="disabled">Disabled (Access Blocked)</option>
                    </select>
                  </div>
                </div>

                {/* GRANULAR PERMISSIONS CHECKBOXES */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">Custom Permissions</span>
                    <span className="text-[11px] text-slate-500">Toggle exactly what this person can access</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {PERMISSION_OPTIONS.map((opt) => {
                      const checked = Boolean(form.permissions[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => togglePermission(opt.key)}
                          className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 cursor-pointer ${
                            checked
                              ? 'bg-blue-50/70 border-blue-300 text-slate-900'
                              : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                          }`}
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <span className="text-xs font-bold block">{opt.label}</span>
                            <span className="text-[10px] text-slate-500 leading-snug block mt-0.5">
                              {opt.description}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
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
                    disabled={saving}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Saving...' : (editingMember ? 'Save Permissions' : 'Add Team Member')}</span>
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
