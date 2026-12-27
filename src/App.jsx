import { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  collection,
  addDoc,
  deleteDoc,
  updateDoc,
  setDoc,
  getDoc,
  doc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';

const MANAGER_EMAIL = 'ahmednitol117@gmail.com';
const STATUS_FILTERS = ['All', 'Pending', 'Approved', 'Rejected'];

const ANNUAL_QUOTA = {
  Casual: 10,
  Sick: 14,
  Earned: 15,
};

function calcDays(start, end) {
  if (!start || !end) return 0;
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const diff = Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
  return diff > 0 ? diff : 0;
}

function formatRequesterLabel(name, designation, headquarter, fallbackEmail = '') {
  const cleanName = (name || '').trim().replace(/\s+/g, ' ');
  const cleanDesig = (designation || '').trim().replace(/\s+/g, '');
  const cleanHq = (headquarter || '').trim().replace(/\s+/g, ' ');
  const parts = [cleanName, cleanDesig, cleanHq].filter(Boolean);
  if (parts.length > 0) return parts.join('_');
  return fallbackEmail;
}

function readCachedProfile(uid) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`team_leave_profile_${uid}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(uid, data) {
  if (!uid) return;
  try {
    localStorage.setItem(
      `team_leave_profile_${uid}`,
      JSON.stringify({
        userName: data.userName || '',
        designation: data.designation || '',
        idNo: data.idNo || '',
        headquarter: data.headquarter || '',
        phoneNumber: data.phoneNumber || '',
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function escapeCsvCell(val) {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [resetting, setResetting] = useState(false);

  // Signup profile fields
  const [userName, setUserName] = useState('');
  const [designation, setDesignation] = useState('SPO');
  const [idNo, setIdNo] = useState('');
  const [headquarter, setHeadquarter] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  // Loaded profile for signed-in user
  const [profile, setProfile] = useState(null);

  const [leaveType, setLeaveType] = useState('Casual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [leaves, setLeaves] = useState([]);
  const [teamLeaves, setTeamLeaves] = useState([]);
  const [managerFilter, setManagerFilter] = useState('All');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [msg, setMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState('');

  const isManager =
    Boolean(user?.email) &&
    user.email.trim().toLowerCase() === MANAGER_EMAIL.trim().toLowerCase();

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (current) => {
      setUser(current);
      if (!current) {
        setProfile(null);
        return;
      }
      const cached = readCachedProfile(current.uid);
      if (cached) setProfile(cached);
      try {
        const snap = await getDoc(doc(db, 'users', current.uid));
        if (snap.exists()) {
          const data = snap.data();
          setProfile(data);
          writeCachedProfile(current.uid, data);
        } else if (!cached) {
          setProfile(null);
        }
      } catch {
        if (!cached) setProfile(null);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!user) {
      setLeaves([]);
      return;
    }
    const q = query(
      collection(db, 'leaveRequests'),
      where('userId', '==', user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setLeaves(rows);
      },
      (err) => setMsg(`Load error: ${err.message}`)
    );
    return unsub;
  }, [user]);

  useEffect(() => {
    if (!user || !isManager) {
      setTeamLeaves([]);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'leaveRequests'),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setTeamLeaves(rows);
      },
      (err) => setMsg(`Manager load error: ${err.message}`)
    );
    return unsub;
  }, [user, isManager]);

  const currentYear = new Date().getFullYear();

  const usedByType = { Casual: 0, Sick: 0, Earned: 0 };
  for (const item of leaves) {
    if (item.status === 'Rejected') continue;
    const yr = item.startDate ? Number(item.startDate.slice(0, 4)) : currentYear;
    if (yr !== currentYear) continue;
    const days = item.totalDays || calcDays(item.startDate, item.endDate);
    if (usedByType[item.leaveType] !== undefined) {
      usedByType[item.leaveType] += days;
    }
  }

  const remainingByType = {
    Casual: Math.max(0, ANNUAL_QUOTA.Casual - usedByType.Casual),
    Sick: Math.max(0, ANNUAL_QUOTA.Sick - usedByType.Sick),
    Earned: Math.max(0, ANNUAL_QUOTA.Earned - usedByType.Earned),
  };

  const handleStartChange = (value) => {
    setStartDate(value);
    if (!endDate || endDate < value) {
      setEndDate(value);
    }
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    const cleanEmail = email.trim();
    try {
      if (mode === 'signup') {
        if (!userName.trim() || !headquarter.trim() || !phoneNumber.trim()) {
          setAuthError('User Name, Headquarter, and Phone Number are required.');
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        const profileData = {
          userName: userName.trim(),
          designation,
          idNo: idNo.trim(),
          headquarter: headquarter.trim(),
          phoneNumber: phoneNumber.trim(),
          email: cleanEmail,
          createdAt: serverTimestamp(),
        };
        try {
          await setDoc(doc(db, 'users', cred.user.uid), profileData);
        } catch (profileErr) {
          setAuthError(`Account created, but profile save failed: ${profileErr.message}`);
        }
        writeCachedProfile(cred.user.uid, profileData);
        setProfile(profileData);
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
      setEmail('');
      setPassword('');
      setUserName('');
      setIdNo('');
      setHeadquarter('');
      setPhoneNumber('');
    } catch (err) {
      setAuthError(err.message);
    }
  };

  const handlePasswordReset = async () => {
    setAuthError('');
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setAuthError('আগে Email বক্সে আপনার ইমেইল লিখুন, তারপর Forgot Password চাপুন।');
      return;
    }
    setResetting(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setAuthError('পাসওয়ার্ড রিসেট লিংক পাঠানো হয়েছে। Inbox ও Spam ফোল্ডার চেক করুন।');
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setResetting(false);
    }
  };

  const handleLeaveSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    const totalDays = calcDays(startDate, endDate);
    if (totalDays <= 0) {
      setMsg('End date must be on or after start date.');
      return;
    }
    const available = remainingByType[leaveType] ?? 0;
    if (totalDays > available) {
      setMsg(`Not enough ${leaveType} balance. Remaining: ${available} day(s).`);
      return;
    }

    const activeProfile = profile || readCachedProfile(user.uid);
    const requesterLabel = formatRequesterLabel(
      activeProfile?.userName,
      activeProfile?.designation,
      activeProfile?.headquarter,
      user.email
    );
    const cleanReason = reason.trim();

    setMsg('');
    setSubmitting(true);
    try {
      await addDoc(collection(db, 'leaveRequests'), {
        userId: user.uid,
        userEmail: user.email,
        userName: activeProfile?.userName || '',
        designation: activeProfile?.designation || '',
        idNo: activeProfile?.idNo || '',
        headquarter: activeProfile?.headquarter || '',
        phoneNumber: activeProfile?.phoneNumber || '',
        requesterLabel,
        leaveType,
        startDate,
        endDate,
        totalDays,
        reason: cleanReason,
        status: 'Pending',
        createdAt: serverTimestamp(),
      });

      let emailSent = false;
      try {
        const serviceId = import.meta.env.VITE_EMAILJS_SERVICE_ID;
        const templateId = import.meta.env.VITE_EMAILJS_TEMPLATE_ID;
        const publicKey = import.meta.env.VITE_EMAILJS_PUBLIC_KEY;

        if (serviceId && templateId && publicKey) {
          const emailRes = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              service_id: serviceId,
              template_id: templateId,
              user_id: publicKey,
              template_params: {
                to_email: MANAGER_EMAIL,
                requester: requesterLabel,
                email: user.email,
                hq: activeProfile?.headquarter || '',
                id_no: activeProfile?.idNo || '',
                phone: activeProfile?.phoneNumber || '',
                leave_type: leaveType,
                start_date: startDate,
                end_date: endDate,
                total_days: totalDays,
                reason: cleanReason,
              },
            }),
          });
          emailSent = emailRes.ok;
        }
      } catch {
        emailSent = false;
      }

      setStartDate('');
      setEndDate('');
      setReason('');
      setMsg(
        emailSent
          ? 'Leave request submitted & email notification sent.'
          : 'Leave request submitted (email notification skipped or failed).'
      );
    } catch (err) {
      setMsg(`Error: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (item) => {
    if (item.status === 'Approved') {
      setMsg('Approved requests cannot be deleted.');
      return;
    }
    setMsg('');
    try {
      await deleteDoc(doc(db, 'leaveRequests', item.id));
      setMsg('Request deleted.');
    } catch (err) {
      setMsg(`Delete error: ${err.message}`);
    }
  };

  const handleStatusUpdate = async (id, currentStatus, nextStatus) => {
    if (updatingId || currentStatus === nextStatus) return;
    setMsg('');
    setUpdatingId(id);
    try {
      await updateDoc(doc(db, 'leaveRequests', id), { status: nextStatus });
      setMsg(`Marked as ${nextStatus}.`);
    } catch (err) {
      setMsg(`Status error: ${err.message}`);
    } finally {
      setUpdatingId('');
    }
  };

  const dateFilteredTeamLeaves = teamLeaves.filter((item) => {
    if (filterFrom && (item.endDate || '') < filterFrom) return false;
    if (filterTo && (item.startDate || '') > filterTo) return false;
    return true;
  });

  const filteredTeamLeaves =
    managerFilter === 'All'
      ? dateFilteredTeamLeaves
      : dateFilteredTeamLeaves.filter((item) => item.status === managerFilter);

  const countByStatus = (status) =>
    status === 'All'
      ? dateFilteredTeamLeaves.length
      : dateFilteredTeamLeaves.filter((item) => item.status === status).length;

  const handleExportCsv = () => {
    const headers = [
      'Requester',
      'User Name',
      'Designation',
      'Headquarter',
      'ID No',
      'Phone Number',
      'Email',
      'Leave Type',
      'Start Date',
      'End Date',
      'Total Days',
      'Status',
      'Reason',
    ];
    const rows = filteredTeamLeaves.map((item) => [
      formatRequesterLabel(
        item.userName,
        item.designation,
        item.headquarter,
        item.requesterLabel || item.userEmail
      ),
      item.userName || '',
      item.designation || '',
      item.headquarter || '',
      item.idNo || '',
      item.phoneNumber || '',
      item.userEmail || '',
      item.leaveType || '',
      item.startDate || '',
      item.endDate || '',
      item.totalDays || calcDays(item.startDate, item.endDate),
      item.status || '',
      item.reason || '',
    ]);

    const csvContent =
      '\uFEFF' +
      [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.setAttribute('download', `team-leave-${managerFilter.toLowerCase()}-${stamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setMsg(`Exported ${filteredTeamLeaves.length} row(s) to CSV.`);
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 400, margin: '48px auto', padding: 16, fontFamily: 'sans-serif' }}>
        <h2>Team Leave — {mode === 'login' ? 'Sign In' : 'Create Account'}</h2>
        <form onSubmit={handleAuth} style={{ display: 'grid', gap: 10 }}>
          {mode === 'signup' && (
            <>
              <input
                type="text"
                placeholder="1) User Name"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                required
              />
              <label style={{ display: 'grid', gap: 4 }}>
                <span>2) Designation</span>
                <select value={designation} onChange={(e) => setDesignation(e.target.value)}>
                  <option value="SPO">SPO</option>
                  <option value="MDs">MDs</option>
                </select>
              </label>
              <input
                type="text"
                placeholder="3) ID No (If any)"
                value={idNo}
                onChange={(e) => setIdNo(e.target.value)}
              />
              <input
                type="text"
                placeholder="4) Headquarter"
                value={headquarter}
                onChange={(e) => setHeadquarter(e.target.value)}
                required
              />
              <input
                type="tel"
                placeholder="5) Phone Number"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                required
              />
            </>
          )}
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password (6+ chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="submit">
            {mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>
        {mode === 'login' && (
          <button
            type="button"
            disabled={resetting}
            onClick={handlePasswordReset}
            style={{ marginTop: 8, width: '100%' }}
          >
            {resetting ? 'Sending reset link...' : 'Forgot Password?'}
          </button>
        )}
        {authError && <p style={{ color: 'crimson' }}>{authError}</p>}
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'login' ? 'signup' : 'login');
            setAuthError('');
          }}
          style={{ marginTop: 12 }}
        >
          {mode === 'login' ? 'Need an account? Sign Up' : 'Have an account? Sign In'}
        </button>
      </div>
    );
  }

  const previewDays = calcDays(startDate, endDate);
  const selectedRemaining = remainingByType[leaveType] ?? 0;

  const currentUserLabel = formatRequesterLabel(
    profile?.userName,
    profile?.designation,
    profile?.headquarter,
    ''
  );

  return (
    <div style={{ maxWidth: 560, margin: '32px auto', padding: 16, fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>Team Leave</h2>
          <small>
            {currentUserLabel ? `${currentUserLabel} • ${user.email}` : user.email}{' '}
            {isManager ? '• Manager' : ''}
          </small>
          {profile && (profile.idNo || profile.phoneNumber) && (
            <div>
              <small style={{ color: '#555' }}>
                {[
                  profile.idNo && `ID: ${profile.idNo}`,
                  profile.phoneNumber,
                ]
                  .filter(Boolean)
                  .join(' | ')}
              </small>
            </div>
          )}
        </div>
        <button onClick={() => signOut(auth)}>Sign Out</button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 8,
          marginTop: 16,
          padding: 12,
          border: '1px solid #ddd',
          borderRadius: 8,
        }}
      >
        {Object.keys(ANNUAL_QUOTA).map((type) => (
          <div key={type} style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 12, color: '#555' }}>{type}</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{remainingByType[type]}d</div>
            <div style={{ fontSize: 11, color: '#777' }}>
              Used {usedByType[type]}/{ANNUAL_QUOTA[type]}
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={handleLeaveSubmit} style={{ display: 'grid', gap: 10, marginTop: 20 }}>
        <label style={{ display: 'grid', gap: 4 }}>
          <span>Leave Type</span>
          <select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
            <option value="Casual">Casual Leave ({remainingByType.Casual}d left)</option>
            <option value="Sick">Sick Leave ({remainingByType.Sick}d left)</option>
            <option value="Earned">Earned Leave ({remainingByType.Earned}d left)</option>
          </select>
        </label>

        <small>
          Available {leaveType} balance ({currentYear}): <strong>{selectedRemaining} day(s)</strong>
        </small>

        <label style={{ display: 'grid', gap: 4 }}>
          <span>From Date (ছুটি শুরু)</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => handleStartChange(e.target.value)}
            required
          />
        </label>

        <label style={{ display: 'grid', gap: 4 }}>
          <span>To Date (ছুটি শেষ)</span>
          <input
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => setEndDate(e.target.value)}
            required
          />
        </label>

        {previewDays > 0 && (
          <small style={{ color: previewDays > selectedRemaining ? 'crimson' : 'inherit' }}>
            Total Days: <strong>{previewDays}</strong>
            {previewDays > selectedRemaining ? ' (Exceeds remaining balance)' : ''}
          </small>
        )}

        <input
          type="text"
          placeholder="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : 'Submit Leave Request'}
        </button>
      </form>
      {msg && <p>{msg}</p>}

      <h3 style={{ marginTop: 28 }}>My Requests</h3>
      {leaves.length === 0 ? (
        <p>No leave requests yet.</p>
      ) : (
        <ul style={{ paddingLeft: 18 }}>
          {leaves.map((item) => {
            const isApproved = item.status === 'Approved';
            return (
              <li
                key={item.id}
                style={{
                  marginBottom: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <div>
                  <strong>{item.leaveType}</strong> ({item.startDate} to {item.endDate}
                  {item.totalDays ? ` • ${item.totalDays}d` : ''}) — {item.status}
                  <br />
                  <small>{item.reason}</small>
                </div>
                <button
                  type="button"
                  disabled={isApproved}
                  onClick={() => handleDelete(item)}
                  title={isApproved ? 'Approved requests cannot be deleted' : 'Delete request'}
                  style={{
                    opacity: isApproved ? 0.5 : 1,
                    cursor: isApproved ? 'not-allowed' : 'pointer',
                  }}
                >
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {isManager && (
        <div style={{ marginTop: 32, paddingTop: 20, borderTop: '1px solid #ddd' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              marginBottom: 10,
            }}
          >
            <h3 style={{ margin: 0 }}>Team Requests (Manager)</h3>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredTeamLeaves.length === 0}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid #ccc',
                background: '#f4f4f4',
                cursor: filteredTeamLeaves.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              Export CSV ({filteredTeamLeaves.length})
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr auto',
              gap: 8,
              marginBottom: 12,
              alignItems: 'end',
            }}
          >
            <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
              <span>From</span>
              <input
                type="date"
                value={filterFrom}
                onChange={(e) => setFilterFrom(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
              <span>To</span>
              <input
                type="date"
                value={filterTo}
                min={filterFrom || undefined}
                onChange={(e) => setFilterTo(e.target.value)}
              />
            </label>
            {(filterFrom || filterTo) && (
              <button
                type="button"
                onClick={() => {
                  setFilterFrom('');
                  setFilterTo('');
                }}
                style={{ padding: '6px 8px' }}
              >
                Clear
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
            {STATUS_FILTERS.map((tab) => {
              const active = managerFilter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setManagerFilter(tab)}
                  style={{
                    fontWeight: active ? 700 : 400,
                    background: active ? '#111' : '#f4f4f4',
                    color: active ? '#fff' : '#111',
                    border: '1px solid #ccc',
                    borderRadius: 6,
                    padding: '6px 10px',
                    cursor: 'pointer',
                  }}
                >
                  {tab} ({countByStatus(tab)})
                </button>
              );
            })}
          </div>

          {filteredTeamLeaves.length === 0 ? (
            <p>No {managerFilter === 'All' ? 'team' : managerFilter.toLowerCase()} requests found.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
              {filteredTeamLeaves.map((item) => {
                const isBusy = updatingId === item.id;
                const approveDisabled = isBusy || item.status === 'Approved';
                const rejectDisabled = isBusy || item.status === 'Rejected';
                const headerLabel = formatRequesterLabel(
                  item.userName,
                  item.designation,
                  item.headquarter,
                  item.requesterLabel || item.userEmail
                );

                return (
                  <li
                    key={item.id}
                    style={{
                      border: '1px solid #ddd',
                      borderRadius: 8,
                      padding: 12,
                      display: 'grid',
                      gap: 8,
                    }}
                  >
                    <div>
                      <strong>{headerLabel}</strong>
                      <br />
                      <small style={{ color: '#555' }}>
                        {[
                          item.idNo && `ID: ${item.idNo}`,
                          item.phoneNumber,
                          item.userEmail,
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </small>
                      <br />
                      {item.leaveType} ({item.startDate} to {item.endDate}
                      {item.totalDays ? ` • ${item.totalDays}d` : ''}) —{' '}
                      <strong>{item.status}</strong>
                      <br />
                      <small>{item.reason}</small>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        disabled={approveDisabled}
                        onClick={() => handleStatusUpdate(item.id, item.status, 'Approved')}
                        style={{
                          opacity: approveDisabled ? 0.5 : 1,
                          cursor: approveDisabled ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={rejectDisabled}
                        onClick={() => handleStatusUpdate(item.id, item.status, 'Rejected')}
                        style={{
                          opacity: rejectDisabled ? 0.5 : 1,
                          cursor: rejectDisabled ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
