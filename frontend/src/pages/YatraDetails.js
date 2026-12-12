import React, { useState, useEffect, useContext, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import Card from '../components/Card';
import Button from '../components/Button';
import { yatraApi, expenseRequestApi, ticketApi, registrationApi, reviewApi, getMediaUrl, getImageUrl } from '../utils/api';
import { AuthContext } from '../context/AuthContext';
import AadharCardLink from '../components/AadharCardLink';
import VisibilityPicker from '../components/VisibilityPicker';
import { visibilityLabel, visibilityValue, userCentreId, managerNames } from '../utils/yatraAccess';
import YatraManagersModal from '../components/YatraManagersModal';
import AddRegistrationModal from '../components/AddRegistrationModal';
import TicketSheet from '../components/TicketSheet';
import ServiceSheets from '../components/ServiceSheets';
import TicketDetailsModal from '../components/TicketDetailsModal';
import TicketJourneys from '../components/TicketJourneys';
import YatraExpenses, { inr } from '../components/YatraExpenses';
import MoreMenu from '../components/MoreMenu';
import ConfirmDelete from '../components/ConfirmDelete';
import ExpenseRequests, { requestsNeedingAction } from '../components/ExpenseRequests';
import ImageCropper, { YATRA_CARD_ASPECT, YATRA_CARD_ASPECT_CSS } from '../components/ImageCropper';
import { usePending } from '../context/PendingContext';
import { useOnChange, useOnReturn } from '../utils/refresh';

// Money totals over the registrations log: the total to be collected (everyone's amount to be paid), what's
// been collected (online + cash), and what's still to be collected.
// Someone who has paid more than their amount doesn't reduce what others still owe.
const RegistrationTotals = ({ list }) => {
  let due = 0, online = 0, cash = 0, remaining = 0, owing = 0;
  for (const r of list) {
    const on = Number(r.paidOnline) || 0, ca = Number(r.paidCash) || 0;
    const amount = Number(r.amountToBePaid) || 0;
    const left = amount - on - ca;
    due += amount; online += on; cash += ca;
    if (left > 0) { remaining += left; owing++; }
  }
  const tiles = [
    ['Total to be collected', inr(due), `${list.length} ${list.length === 1 ? 'registration' : 'registrations'}`, 'var(--text-primary)'],
    ['Total collection', inr(online + cash), due > 0 ? `${Math.round(((online + cash) / due) * 100)}% of the total` : null, 'var(--accent-success)'],
    ['Online collection', inr(online), null, 'var(--text-primary)'],
    ['Cash collection', inr(cash), null, 'var(--text-primary)'],
    ['Remaining to be collected', inr(remaining), owing ? `from ${owing} ${owing === 1 ? 'person' : 'people'}` : 'Everyone has paid', remaining > 0 ? 'var(--accent-danger)' : 'var(--accent-success)']
  ];
  return (
    <div className="reg-totals">
      {tiles.map(([label, value, sub, color]) => (
        <div key={label} className="reg-total">
          <p className="reg-total-label">{label}</p>
          <p className="reg-total-value" style={{ color }}>{value}</p>
          {sub && <p className="reg-total-sub">{sub}</p>}
        </div>
      ))}
    </div>
  );
};

const TABS = ['expenses', 'tickets', 'expenseRequests', 'ticketSheet', 'services', 'registrationsLog', 'requests', 'reviews'];
// Sections that load their own data. Once opened they stay loaded (hidden when another tab is shown),
// so going back is instant and keeps your place; they refresh quietly each time they're shown again.
// After the page has loaded, the rest are loaded in the background so the first click is quick too.
const KEPT = ['expenses', 'expenseRequests', 'ticketSheet', 'services'];
const Kept = ({ name, activeTab, loaded, children }) => (loaded.has(name)
  ? <div hidden={activeTab !== name}>{React.cloneElement(children, { active: activeTab === name })}</div>
  : null);

const YatraDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  // A link can open a given tab, e.g. /yatra/:id?tab=requests from the "new enrolment requests" notice
  const [activeTab, setActiveTab] = useState(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return TABS.includes(t) ? t : 'expenses';
  });
  const [loadedTabs, setLoadedTabs] = useState(() => new Set());
  // Opening a link to another tab while this yatra is open (e.g. tapping a notification) switches to it
  const { search } = useLocation();
  useEffect(() => {
    const t = new URLSearchParams(search).get('tab');
    if (TABS.includes(t)) setActiveTab(t);
  }, [search]);
  useEffect(() => { if (KEPT.includes(activeTab)) setLoadedTabs(s => (s.has(activeTab) ? s : new Set([...s, activeTab]))); }, [activeTab]);
  
  const [yatra, setYatra] = useState(null);
  const [canManage, setCanManage] = useState(false); // from the server: its managers or an admin of the yatra's centre
  const [canDelete, setCanDelete] = useState(false); // co-managers manage but can't delete
  const [isManagersOpen, setManagersOpen] = useState(false);
  const [tickets, setTickets] = useState([]);
  const [cancelledTickets, setCancelledTickets] = useState({});   // journey key -> number cancelled
  const [registrationsLog, setRegistrationsLog] = useState([]);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [ticketToDelete, setTicketToDelete] = useState(null);
  const [regToDelete, setRegToDelete] = useState(null);
  const [addRegOpen, setAddRegOpen] = useState(false);
  const [ticketDetailsFor, setTicketDetailsFor] = useState(null);
  const [ticketNotice, setTicketNotice] = useState('');
  // Expense requests waiting on me (managers: to review; participants: sent back to me)
  const [expenseReqCount, setExpenseReqCount] = useState(0);
  const [requests, setRequests] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [myRegStatus, setMyRegStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const { user } = useContext(AuthContext);
  const myExistingReview = reviews.find(r => r.user?._id === user?.id || r.user?._id === user?._id || r.user === user?.id || r.user === user?._id);

  // Modal states

  const [isTicketModalOpen, setTicketModalOpen] = useState(false);
  const [ticketSaving, setTicketSaving] = useState(false);
  const [newTicket, setNewTicket] = useState({ name: '', from: '', to: '', paymentBy: '', ticketFile: null, ticketCancellationFile: null });
  const [isEditTicketModalOpen, setEditTicketModalOpen] = useState(false);
  const [editTicketData, setEditTicketData] = useState(null);

  const [isEnrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrollData, setEnrollData] = useState({ paymentRefId: '', paymentScreenshot: null });

  const [isRegEditModalOpen, setRegEditModalOpen] = useState(false);
  const [editRegData, setEditRegData] = useState(null);

  const [selectedUser, setSelectedUser] = useState(null); // For User details modal
  const [isUserModalOpen, setUserModalOpen] = useState(false);

  const [newReview, setNewReview] = useState({ rating: 5, comment: '' });

  const [isEditYatraModalOpen, setEditYatraModalOpen] = useState(false);
  const [editYatraData, setEditYatraData] = useState(null);
  const [myRegDetails, setMyRegDetails] = useState(null); // Full registration details for participant

  const [cropperImageSrc, setCropperImageSrc] = useState(null);

  const handleFileSelect = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setCropperImageSrc(ev.target.result);
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const isManagerOrAdmin = user?.role === 'Admin' || user?.role === 'Manager';

        // Load everything in parallel. Pending enrollment requests are only returned to the yatra's
        // own manager (or an admin); the server refuses other managers, which we treat as "none".
        const [yatraRes, reviewRes, myStatusRes, tickRes, logRes, reqRes] = await Promise.all([
          yatraApi.getById(id),
          reviewApi.getAll(id).catch(() => null),
          registrationApi.myStatus(id).catch(() => null),
          isManagerOrAdmin ? ticketApi.getAll(id).catch(() => null) : null,
          isManagerOrAdmin ? registrationApi.getAll(id, { status: 'Approved' }).catch(() => null) : null,
          isManagerOrAdmin ? registrationApi.getAll(id, { status: 'Pending' }).catch(() => null) : null
        ]);
        expenseRequestApi.list(id)
          .then(res => setExpenseReqCount(requestsNeedingAction(res.data.requests || [], res.data.can?.manage)))
          .catch(() => {});

        if (yatraRes.data.success) {
          setYatra(yatraRes.data.yatra);
          setCanManage(Boolean(yatraRes.data.canManage));
          setCanDelete(Boolean(yatraRes.data.canDelete));
        }

        if (reviewRes?.data.success) {
          const list = reviewRes.data.reviews;
          setReviews(list);
          const existing = list.find(r => r.user?._id === user?.id || r.user?._id === user?._id || r.user === user?.id || r.user === user?._id);
          if (existing) {
            setNewReview({ rating: existing.rating, comment: existing.comment });
          }
        }

        if (myStatusRes?.data.success && myStatusRes.data.registration) {
          const reg = myStatusRes.data.registration;
          setMyRegStatus(reg);
          setMyRegDetails(reg); // store full details for financial display
        }

        if (tickRes?.data.success) { setTickets(tickRes.data.tickets); setCancelledTickets(tickRes.data.cancelled || {}); }
        if (logRes?.data.success) setRegistrationsLog(logRes.data.registrations);
        if (reqRes?.data.success) setRequests(reqRes.data.registrations);
      } catch (error) {
        console.error("Failed to fetch yatra details:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [id, user]);

  // Load the other sections in the background once the page is up (when the browser is idle)
  useEffect(() => {
    if (loading || !yatra) return undefined;
    const go = () => setLoadedTabs(s => new Set([...s, ...KEPT]));
    if (window.requestIdleCallback) {
      const h = window.requestIdleCallback(go, { timeout: 2500 });
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(go, 1200);
    return () => clearTimeout(t);
  }, [loading, yatra]);

  // New enrolment requests (or my own enrolment being approved) show up without reloading: the pending
  // counts are checked every 30 seconds, and these lists are fetched again when they change.
  const { counts, refresh: refreshPending } = usePending();
  const reloadRegistrations = useCallback(() => {
    registrationApi.getAll(id, { status: 'Pending' }).then(res => res.data.success && setRequests(res.data.registrations)).catch(() => {});
    registrationApi.getAll(id, { status: 'Approved' }).then(res => res.data.success && setRegistrationsLog(res.data.registrations)).catch(() => {});
  }, [id]);
  useOnChange(counts && canManage ? (counts.enrolments?.byYatra?.[id]?.stamp || 'none') : null, reloadRegistrations);
  // Another manager added, edited, approved or removed a registration
  useOnChange(counts && canManage ? (counts.registrations?.[id] || 'none') : null, reloadRegistrations);
  useOnChange(counts ? (counts.me?.enrolments?.[id] || 'none') : null, () => {
    registrationApi.myStatus(id).then(res => {
      const reg = res.data.success ? res.data.registration : null;
      setMyRegStatus(reg); setMyRegDetails(reg);
    }).catch(() => {});
  });

  // Show what others changed while this page was open: the yatra itself (fee, dates, status…), my enrolment,
  // and the tab that's open. (The sections kept loaded in the background refresh themselves.)
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const reloadTab = useCallback((tab) => {
    if (tab === 'tickets' && isStaff) {
      ticketApi.getAll(id).then(res => { if (res.data.success) { setTickets(res.data.tickets); setCancelledTickets(res.data.cancelled || {}); } }).catch(() => {});
    }
    if ((tab === 'registrationsLog' || tab === 'requests') && isStaff) reloadRegistrations();
    if (tab === 'reviews') reviewApi.getAll(id).then(res => res.data.success && setReviews(res.data.reviews)).catch(() => {});
  }, [id, isStaff, reloadRegistrations]);
  const reloadPage = useCallback(() => {
    yatraApi.getById(id).then(res => {
      if (!res.data.success) return;
      setYatra(res.data.yatra);
      setCanManage(Boolean(res.data.canManage));
      setCanDelete(Boolean(res.data.canDelete));
    }).catch(() => {});
    registrationApi.myStatus(id).then(res => {
      if (!res.data.success) return;
      setMyRegStatus(res.data.registration); setMyRegDetails(res.data.registration);
    }).catch(() => {});
    reloadTab(activeTab);
  }, [id, activeTab, reloadTab]);
  useOnReturn(reloadPage, !loading && Boolean(yatra));
  // Switching to a tab that isn't kept loaded shows it fresh
  const shownTab = React.useRef(activeTab);
  useEffect(() => {
    if (shownTab.current !== activeTab && !loading) reloadTab(activeTab);
    shownTab.current = activeTab;
  }, [activeTab, loading, reloadTab]);

  /* --- Ticket Handlers --- */
  // What was read from a ticket's PDF, for the Tickets tab
  const ticketReadNotice = (t) => {
    const d = t.details;
    if (d && d.trainNumber && d.passengers?.length) return `Read from the ${d.fromPicture ? 'picture in the PDF' : 'PDF'}: train ${d.trainNumber}, ${d.passengers.length} passenger${d.passengers.length === 1 ? '' : 's'}. They're on the Seat Allotment sheet.${d.fromPicture ? ' Check the names and seats, as pictures are read less reliably.' : ''}`;
    if (d && d.status === 'picture') return '';
    if (d && d.status === 'notPdf') return "This ticket isn't a PDF, so its seats couldn't be read. Use ⋯ › Ticket details to type them in.";
    return "Couldn't read the seats from this ticket. Use ⋯ › Ticket details to type them in.";
  };
  // Tickets that are pictures in the PDF are read one at a time after the upload (each takes a few seconds)
  const readPictures = async (list, notice) => {
    const pending = list.filter(t => t.details?.status === 'picture' && t.details.pages?.length);
    if (!pending.length) return;
    let read = 0, failed = [], added = [];
    for (const t of pending) {
      try {
        const res = await ticketApi.readAgain(t._id, `Reading the picture on page ${t.details.pages.join(', ')}`);
        const fresh = [res.data.ticket, ...(res.data.added || [])];
        added.push(...(res.data.added || []));
        setTickets(all => [...all.filter(x => !fresh.some(f => f._id === x._id)), ...fresh]);
        if (res.data.ticket.details?.status === 'picture') failed.push(t.details.pages[0]); else read++;
      } catch (err) {
        failed.push(t.details.pages[0]);
      }
    }
    const parts = [notice];
    if (read) parts.push(`${read === 1 ? 'One ticket was' : `${read} tickets were`} read from ${read === 1 ? 'a picture' : 'pictures'}: check the names and seats.`);
    if (failed.length) parts.push(`${failed.length === 1 ? `The picture on page ${failed[0]}` : `The pictures on pages ${failed.join(', ')}`} couldn't be read: use ⋯ › Ticket details to type ${failed.length === 1 ? 'it' : 'them'} in.`);
    setTicketNotice(parts.filter(Boolean).join(' '));
  };

  const handleAddTicket = async (e) => {
    e.preventDefault();
    if (ticketSaving) return;
    setTicketSaving(true);
    try {
      const formData = new FormData();
      formData.append('yatraId', id);
      formData.append('name', newTicket.name);
      formData.append('from', newTicket.from);
      formData.append('to', newTicket.to);
      formData.append('paymentBy', newTicket.paymentBy);
      if (newTicket.ticketFile) {
        formData.append('ticketFile', newTicket.ticketFile);
      }
      if (newTicket.ticketCancellationFile) {
        formData.append('ticketCancellationFile', newTicket.ticketCancellationFile);
      }

      const res = await ticketApi.add(formData); 
      if (res.data.success) {
        const added = res.data.tickets || [res.data.ticket];
        setTickets(list => [...list, ...added]);
        const notice = added.length > 1 ? res.data.message : ticketReadNotice(res.data.ticket);
        setTicketNotice(notice);
        setTicketModalOpen(false);
        setNewTicket({ name: '', from: '', to: '', paymentBy: '', ticketFile: null, ticketCancellationFile: null });
        await readPictures(added, added.length > 1 ? res.data.message : '');
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to add ticket');
    } finally {
      setTicketSaving(false);
    }
  };

  const handleEditTicketSubmit = async (e) => {
    e.preventDefault();
    try {
      const formData = new FormData();
      formData.append('name', editTicketData.name);
      formData.append('from', editTicketData.from);
      formData.append('to', editTicketData.to);
      formData.append('paymentBy', editTicketData.paymentBy);
      if (editTicketData.newTicketFile) {
        formData.append('ticketFile', editTicketData.newTicketFile);
      }
      if (editTicketData.newTicketCancellationFile) {
        formData.append('ticketCancellationFile', editTicketData.newTicketCancellationFile);
      }

      const res = await ticketApi.update(editTicketData._id, formData);
      if (res.data.success) {
        const extra = (res.data.tickets || []).filter(t => t._id !== res.data.ticket._id);
        setTickets(list => [...list.map(t => t._id === res.data.ticket._id ? res.data.ticket : t), ...extra]);
        if (editTicketData.newTicketFile) setTicketNotice(extra.length ? res.data.message : ticketReadNotice(res.data.ticket));
        setEditTicketModalOpen(false);
        if (editTicketData.newTicketFile) await readPictures([res.data.ticket, ...extra], extra.length ? res.data.message : '');
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to update ticket');
    }
  };

  // Called from the confirmation window (which shows any error)
  const handleDeleteTicket = async (ticketId) => {
    await ticketApi.delete(ticketId);
    setTickets(list => list.filter(t => t._id !== ticketId));
    setTicketToDelete(null);
  };

  /* --- Registration / Enrollment Handlers --- */
  const handleDeleteReg = async (regId) => {
    await registrationApi.delete(regId);
    setRegistrationsLog(list => list.filter(r => r._id !== regId));
    setRegToDelete(null);
  };

  const handleEnrollSubmit = async (e) => {
    e.preventDefault();
    try {
      const formData = new FormData();
      formData.append('yatraId', id);
      formData.append('paymentRefId', enrollData.paymentRefId);
      if (enrollData.paymentScreenshot) {
        formData.append('paymentScreenshot', enrollData.paymentScreenshot);
      }
      
      const res = await registrationApi.register(formData);
      if (res.data.success) {
        setMyRegStatus(res.data.registration);
        alert("Successfully registered for Yatra. Awaiting Manager approval.");
        setEnrollModalOpen(false);
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to enroll');
    }
  };

  const handleApproveReg = async (reg) => {
    try {
      const res = await registrationApi.approve(reg._id, 'Approve');
      if (res.data.success) {
        setRequests(list => list.filter(r => r._id !== reg._id));
        setRegistrationsLog(list => [...list, res.data.registration]);
        refreshPending();
      }
    } catch (error) {
      alert("Failed to approve registration");
    }
  };

  const handleRejectReg = async (reg) => {
    if(!window.confirm("Reject this registration request?")) return;
    try {
      const res = await registrationApi.approve(reg._id, 'Reject');
      if (res.data.success) {
        setRequests(list => list.filter(r => r._id !== reg._id));
        refreshPending();
      }
    } catch (error) {
      alert("Failed to reject registration");
    }
  };

  const handleUpdateRegDetails = async (e) => {
    e.preventDefault();
    try {
      const res = await registrationApi.updateDetails(editRegData._id, editRegData);
      if (res.data.success) {
        setRegistrationsLog(registrationsLog.map(reg => reg._id === editRegData._id ? res.data.registration : reg));
        setRegEditModalOpen(false);
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to update registration details');
    }
  };

  /* --- Review Handler --- */
  const handleAddReview = async (e) => {
    e.preventDefault();
    try {
      const res = await reviewApi.add({ yatraId: id, ...newReview });
      if (res.data.success) {
        const populatedReview = { ...res.data.review, user: { _id: user.id || user._id, firstName: user.firstName, lastName: user.lastName } };
        setReviews([populatedReview, ...reviews]);
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to add review');
    }
  };

  const handleUpdateReview = async (e) => {
    e.preventDefault();
    try {
      const res = await reviewApi.update(myExistingReview._id, { rating: newReview.rating, comment: newReview.comment });
      if (res.data.success) {
        setReviews(reviews.map(r => r._id === myExistingReview._id ? { ...res.data.review, user: myExistingReview.user } : r));
        alert("Review updated successfully!");
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to update review');
    }
  };

  /* --- Yatra Edit/Delete Handlers --- */
  const handleEditYatraSubmit = async (e) => {
    e.preventDefault();
    try {
      const formData = new FormData();
      formData.append('title', editYatraData.title);
      formData.append('description', editYatraData.description);
      formData.append('destination', editYatraData.destination);
      formData.append('startDate', editYatraData.startDate);
      formData.append('endDate', editYatraData.endDate);
      formData.append('registrationFee', editYatraData.registrationFee);

      if (editYatraData.upiId !== undefined) formData.append('upiId', editYatraData.upiId);
      if (editYatraData.visibility) formData.append('visibility', JSON.stringify(editYatraData.visibility));
      if (editYatraData.newThumbnail) formData.append('thumbnail', editYatraData.newThumbnail);
      if (editYatraData.newQrCode) formData.append('qrCode', editYatraData.newQrCode);

      const oldFee = Number(yatra.registrationFee) || 0;
      const res = await yatraApi.update(id, formData);
      if (res.data.success) {
        setYatra(res.data.yatra);
        // A new registration fee replaces the old fee on enrolments (amounts set by hand stay);
        // show it in the registrations log
        if (res.data.registrationsUpdated) {
          const fee = res.data.yatra.registrationFee;
          setRegistrationsLog(log => log.map(reg => ((reg.amountToBePaid || 0) === oldFee ? { ...reg, amountToBePaid: fee } : reg)));
        }
        setEditYatraModalOpen(false);
      }
    } catch (error) {
      alert(error.response?.data?.message || 'Failed to update yatra');
    }
  };

  // Reload the yatra after its managers change; close the managers window if I no longer manage it
  const refreshYatra = async () => {
    try {
      const res = await yatraApi.getById(id);
      if (!res.data.success) return;
      setYatra(res.data.yatra);
      setCanManage(Boolean(res.data.canManage));
      setCanDelete(Boolean(res.data.canDelete));
      if (!res.data.canManage) setManagersOpen(false);
    } catch {
      // The yatra may no longer be visible to me
    }
  };

  // Called from the confirmation window (which shows any error)
  const handleDeleteYatra = async () => {
    await yatraApi.delete(id);
    navigate('/');
  };

  if (loading) return <div style={{ padding: '24px', textAlign: 'center' }}>Loading details...</div>;
  if (!yatra) return <div style={{ padding: '24px', textAlign: 'center' }}>Yatra not found.</div>;

  const isManagerOrAdmin = user?.role === 'Admin' || user?.role === 'Manager';
  const isYatraOwner = canManage;
  const statusColor = yatra.status === 'Ongoing' ? 'var(--accent-success)' : yatra.status === 'Completed' ? 'var(--text-secondary)' : 'var(--accent-primary)';
  const statusBg = yatra.status === 'Ongoing' ? 'rgba(16,185,129,0.15)' : yatra.status === 'Completed' ? 'rgba(var(--tint-rgb),0.08)' : 'rgba(212,175,55,0.15)';
  const metaChipStyle = { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '20px', background: 'rgba(var(--tint-rgb),0.04)', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem' };

  const openEditYatra = () => {
    setEditYatraData({
      title: yatra.title,
      description: yatra.description,
      destination: yatra.destination,
      startDate: yatra.startDate?.slice(0, 10),
      endDate: yatra.endDate?.slice(0, 10),
      registrationFee: yatra.registrationFee,
      upiId: yatra.upiId || '',
      visibility: visibilityValue(yatra)
    });
    setEditYatraModalOpen(true);
  };
  const ownerBtnStyle = { width: 'auto', padding: '6px 14px', fontSize: '0.85rem' };

  return (
    <>
      {confirmDeleteOpen && (
        <ConfirmDelete title="Delete this yatra?" confirmLabel="Delete yatra" onConfirm={handleDeleteYatra} onClose={() => setConfirmDeleteOpen(false)}>
          <p><strong>{yatra.title}</strong> will be removed for everyone, along with its seat allotment sheet and expense requests. This can't be undone.</p>
        </ConfirmDelete>
      )}

      {addRegOpen && (
        <AddRegistrationModal yatraId={id} fee={yatra.registrationFee} onClose={() => setAddRegOpen(false)}
          onAdded={(reg) => {
            setRegistrationsLog(list => [...list.filter(r => r._id !== reg._id), reg]);
            setRequests(list => list.filter(r => r._id !== reg._id));
            setAddRegOpen(false);
          }} />
      )}

      {regToDelete && (
        <ConfirmDelete title="Delete this registration?" confirmLabel="Delete registration" onConfirm={() => handleDeleteReg(regToDelete._id)} onClose={() => setRegToDelete(null)}>
          <p><strong>{regToDelete.user?.firstName} {regToDelete.user?.lastName}</strong> will be removed from this yatra, along with the amounts recorded for them (₹{regToDelete.paidOnline || 0} online, ₹{regToDelete.paidCash || 0} cash). They can enrol again later. This can't be undone.</p>
        </ConfirmDelete>
      )}
      {ticketDetailsFor && (
        <TicketDetailsModal ticket={ticketDetailsFor} onClose={() => setTicketDetailsFor(null)} onSaved={(t) => { setTickets(list => list.map(x => x._id === t._id ? t : x)); setTicketDetailsFor(null); setTicketNotice('Ticket details saved. They\'re on the Seat Allotment sheet.'); }} />
      )}
      {ticketToDelete && (
        <ConfirmDelete title="Delete this ticket?" confirmLabel="Delete ticket" onConfirm={() => handleDeleteTicket(ticketToDelete._id)} onClose={() => setTicketToDelete(null)}>
          <p><strong>{ticketToDelete.name}</strong> ({ticketToDelete.from} ➔ {ticketToDelete.to}) and its files will be removed. This can't be undone.</p>
        </ConfirmDelete>
      )}
      <div className="animate-fade-in" style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
      {/* Header: 5:2 thumbnail (same shape as the yatra cards) beside the yatra details */}
      <div className="yatra-header" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 9fr) minmax(0, 11fr)', gap: '32px', alignItems: 'center', marginBottom: '32px' }}>
        <div style={{ width: '100%', aspectRatio: YATRA_CARD_ASPECT_CSS, borderRadius: '16px', overflow: 'hidden', border: '1px solid var(--border-color)', background: 'linear-gradient(135deg,rgba(212,175,55,0.18),rgba(16,185,129,0.12))', boxShadow: 'var(--glass-shadow)' }}>
          {yatra.thumbnail && (
            <img src={getImageUrl(yatra.thumbnail, 1000)} alt={yatra.title} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          )}
        </div>

        <div>
          {(yatra.status || isYatraOwner) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              {yatra.status && (
                <span style={{ display: 'inline-block', background: statusBg, color: statusColor, padding: '4px 12px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: '600' }}>
                  {yatra.status}
                </span>
              )}
              {isYatraOwner && (
                <span style={{ display: 'inline-block', background: 'rgba(212,175,55,0.08)', color: 'var(--accent-secondary)', border: '1px solid var(--border-gold)', padding: '3px 12px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: '500' }}>
                  ★ You manage this Yatra
                </span>
              )}
            </div>
          )}
          <h1 className="yatra-title" style={{ fontSize: '2.4rem', lineHeight: 1.15, marginBottom: '16px' }}>{yatra.title}</h1>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
            <span style={metaChipStyle}>📍 {yatra.destination}</span>
            <span style={metaChipStyle}>📅 {new Date(yatra.startDate).toLocaleDateString()} – {new Date(yatra.endDate).toLocaleDateString()}</span>
            <span style={metaChipStyle}>💰 ₹{Number(yatra.registrationFee || 0).toLocaleString('en-IN')}</span>
            <span style={metaChipStyle}>🌐 {visibilityLabel(yatra)}</span>
            {managerNames(yatra) && <span style={metaChipStyle}>👤 {managerNames(yatra)}</span>}
          </div>

          {yatra.description && <p style={{ marginBottom: '20px' }}>{yatra.description}</p>}

          {/* Edit / Managers / Delete - for the yatra's managers and its centre's admins (co-managers can't delete) */}
          {isYatraOwner && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
              <Button variant="default" style={ownerBtnStyle} onClick={openEditYatra}>✏️ Edit Details</Button>
              <Button variant="default" style={ownerBtnStyle} onClick={() => setManagersOpen(true)}>👥 Managers</Button>
              {canDelete && <MoreMenu label="More yatra actions" items={[{ label: 'Delete yatra…', danger: true, onClick: () => setConfirmDeleteOpen(true) }]} />}
            </div>
          )}

          {(user?.role === 'Participant' || user?.role === 'Manager' || user?.role === 'Admin') && yatra.status !== 'Completed' && (
            myRegStatus ? (
              <div>
                {myRegStatus.status === 'Pending' && (
                  <span style={{ background: 'rgba(245, 158, 11, 0.15)', color: 'var(--accent-warning)', padding: '8px 16px', borderRadius: '8px', fontWeight: '600', fontSize: '0.95rem', display: 'inline-block', whiteSpace: 'nowrap' }}>
                    ⏳ Enrollment Pending Approval
                  </span>
                )}
                {myRegStatus.status === 'Approved' && (
                  <span style={{ background: 'rgba(16, 185, 129, 0.15)', color: 'var(--accent-success)', padding: '8px 16px', borderRadius: '8px', fontWeight: '600', fontSize: '0.95rem', display: 'inline-block', whiteSpace: 'nowrap' }}>
                    ✅ Registered
                  </span>
                )}
                {myRegStatus.status === 'Rejected' && (
                  <span style={{ background: 'rgba(239, 68, 68, 0.15)', color: 'var(--accent-danger)', padding: '8px 16px', borderRadius: '8px', fontWeight: '600', fontSize: '0.95rem', display: 'inline-block', whiteSpace: 'nowrap' }}>
                    ❌ Enrollment Rejected
                  </span>
                )}
              </div>
            ) : user?.role === 'Participant' && user?.verificationStatus !== 'Verified' ? (
              // The server also refuses enrolment from unverified participants
              <div>
                <Button variant="default" disabled title="Your profile must be verified before you can enroll" style={{ width: 'auto', padding: '10px 28px' }}>🔒 Enroll in Yatra</Button>
                <p style={{ marginTop: '8px', fontSize: '0.85rem', color: 'var(--accent-warning)' }}>
                  {user?.verificationStatus === 'Pending'
                    ? 'Your verification is pending. You can enroll once an admin verifies your profile.'
                    : <>Only verified members can enroll. <span onClick={() => navigate('/profile')} style={{ textDecoration: 'underline', cursor: 'pointer' }}>Complete your profile and request verification</span>.</>}
                </p>
              </div>
            ) : (
              <Button variant="primary" onClick={() => setEnrollModalOpen(true)} style={{ width: 'auto', padding: '10px 28px' }}>Enroll in Yatra</Button>
            )
          )}
        </div>
      </div>

      {/* Participant financial summary when approved */}
      {user?.role === 'Participant' && myRegDetails?.status === 'Approved' && (
        <div style={{ marginBottom: '24px', padding: '16px', background: 'rgba(212,175,55,0.05)', borderRadius: '12px', border: '1px solid var(--border-gold)' }}>
          <h3 style={{ marginBottom: '12px', fontSize: '1rem' }}>💳 My Payment Summary</h3>
          <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
            <div style={{ background: 'rgba(var(--tint-rgb),0.05)', padding: '12px', borderRadius: '8px', textAlign: 'center' }}>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Total Amount</p>
              <p style={{ fontSize: '1.3rem', fontWeight: '700' }}>₹{myRegDetails.amountToBePaid ?? yatra.registrationFee}</p>
            </div>
            <div style={{ background: 'rgba(16,185,129,0.1)', padding: '12px', borderRadius: '8px', textAlign: 'center' }}>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Paid</p>
              <p style={{ fontSize: '1.3rem', fontWeight: '700', color: 'var(--accent-success)' }}>₹{(myRegDetails.paidOnline || 0) + (myRegDetails.paidCash || 0)}</p>
            </div>
            <div style={{ background: 'rgba(239,68,68,0.1)', padding: '12px', borderRadius: '8px', textAlign: 'center' }}>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Remaining</p>
              <p style={{ fontSize: '1.3rem', fontWeight: '700', color: 'var(--accent-danger)' }}>₹{Math.max(0, (myRegDetails.amountToBePaid ?? yatra.registrationFee) - (myRegDetails.paidOnline || 0) - (myRegDetails.paidCash || 0))}</p>
            </div>
          </div>
        </div>
      )}

      


      {isManagerOrAdmin ? (
        <>
          <div className="tab-row" style={{ display: 'flex', gap: '16px', marginBottom: '24px', flexWrap: 'wrap' }}>
            <Button variant={activeTab === 'expenses' ? 'primary' : 'default'} onClick={() => setActiveTab('expenses')} style={{ width: 'auto' }}>Expenses</Button>
            {isYatraOwner && <Button variant={activeTab === 'tickets' ? 'primary' : 'default'} onClick={() => setActiveTab('tickets')} style={{ width: 'auto' }}>Tickets</Button>}
            {(isYatraOwner || myRegStatus?.status === 'Approved') && (
              <Button variant={activeTab === 'expenseRequests' ? 'primary' : 'default'} onClick={() => setActiveTab('expenseRequests')} style={{ width: 'auto' }}>
                Expense Requests{expenseReqCount > 0 && <span className="tab-count" aria-label={expenseReqCount + ' waiting'}>{expenseReqCount}</span>}
              </Button>
            )}
            <Button variant={activeTab === 'ticketSheet' ? 'primary' : 'default'} onClick={() => setActiveTab('ticketSheet')} style={{ width: 'auto' }}>Seat Allotment &amp; Itinerary</Button>
            <Button variant={activeTab === 'services' ? 'primary' : 'default'} onClick={() => setActiveTab('services')} style={{ width: 'auto' }}>Services</Button>
            <Button variant={activeTab === 'registrationsLog' ? 'primary' : 'default'} onClick={() => setActiveTab('registrationsLog')} style={{ width: 'auto' }}>Registrations Log</Button>
            {isYatraOwner && (
              <Button variant={activeTab === 'requests' ? 'primary' : 'default'} onClick={() => setActiveTab('requests')} style={{ width: 'auto' }}>
                Requests{requests.length > 0 && <span className="tab-count" aria-label={requests.length + ' waiting'}>{requests.length}</span>}
              </Button>
            )}
            <Button variant={activeTab === 'reviews' ? 'primary' : 'default'} onClick={() => setActiveTab('reviews')} style={{ width: 'auto' }}>Reviews</Button>
          </div>

          <Card>
            <Kept name="expenses" activeTab={activeTab} loaded={loadedTabs}><YatraExpenses yatraId={id} canEdit={isYatraOwner} /></Kept>
            {(isYatraOwner || myRegStatus?.status === 'Approved') && (
              <Kept name="expenseRequests" activeTab={activeTab} loaded={loadedTabs}><ExpenseRequests yatraId={id} userId={user?.id || user?._id} onCountChange={setExpenseReqCount} /></Kept>
            )}
            <Kept name="ticketSheet" activeTab={activeTab} loaded={loadedTabs}><TicketSheet yatraId={id} yatraTitle={yatra.title} /></Kept>
            <Kept name="services" activeTab={activeTab} loaded={loadedTabs}><ServiceSheets yatraId={id} yatraTitle={yatra.title} me={user?.id || user?._id} /></Kept>

            {activeTab === 'tickets' && isYatraOwner && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                  <h2>Tickets</h2>
                  {isYatraOwner && <Button style={{ width: 'auto' }} onClick={() => setTicketModalOpen(true)}>+ Add Ticket</Button>}
                </div>
                {ticketNotice && <p role="status" style={{ fontSize: '0.9rem', marginBottom: '14px', color: 'var(--text-primary)' }}>{ticketNotice}</p>}
                
                <TicketJourneys tickets={tickets} canEdit={isYatraOwner}
                  cancelled={cancelledTickets}
                  onCancelledChange={async (key, count) => {
                    const res = await ticketApi.setCancelled(id, key, count);
                    setCancelledTickets(res.data.cancelled || {});
                  }}
                  onEdit={(t) => { setEditTicketData(t); setEditTicketModalOpen(true); }}
                  onDetails={setTicketDetailsFor}
                  onReadFares={async () => {
                    let checked = 0, found = 0, failed = 0;
                    for (let round = 0; round < 50; round++) {
                      const res = await ticketApi.readFares(id);
                      checked += res.data.checked; found += res.data.found; failed += res.data.failed.length;
                      if (!res.data.remaining || !res.data.checked) break;
                    }
                    const all = await ticketApi.getAll(id);
                    if (all.data.success) setTickets(all.data.tickets);
                    const none = checked - found - failed;
                    return `Found the fare on ${found} of ${checked} ticket${checked === 1 ? '' : 's'}.${none > 0 ? ` ${none} ${none === 1 ? 'has' : 'have'} no fare printed: enter ${none === 1 ? 'it' : 'them'} in ⋯ › Ticket details.` : ''}${failed ? ` ${failed} couldn't be downloaded.` : ''}`;
                  }}
                  onDelete={setTicketToDelete}
                  onRead={async (t) => {
                    try {
                      const res = await ticketApi.readAgain(t._id, t.details?.status === 'picture' ? `Reading the picture on page ${(t.details.pages || []).join(', ')}` : undefined);
                      const fresh = [res.data.ticket, ...(res.data.added || [])];
                      setTickets(all => [...all.filter(x => !fresh.some(f => f._id === x._id)), ...fresh]);
                      setTicketNotice(res.data.message);
                    } catch (err) { alert(err.response?.data?.message || 'Could not read the ticket.'); }
                  }} />
              </div>
            )}

            {activeTab === 'registrationsLog' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                  <h2>Registrations Log</h2>
                  {isYatraOwner && <Button style={{ width: 'auto' }} onClick={() => setAddRegOpen(true)}>+ Add entry</Button>}
                </div>
                <RegistrationTotals list={registrationsLog} />
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
                      <th style={{ padding: '12px 8px 12px 12px', color: 'var(--text-secondary)', width: '1%' }} aria-label="Number">#</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Participant</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Amount to be paid</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Paid Online</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Paid Cash</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Left to be paid</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)', minWidth: '160px' }}>Remark</th>
                      <th style={{ padding: '12px', color: 'var(--text-secondary)' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registrationsLog.map((reg, i) => {
                      const left = (reg.amountToBePaid || 0) - (reg.paidOnline || 0) - (reg.paidCash || 0);
                      return (
                      <tr key={reg._id} style={{ borderBottom: '1px solid rgba(var(--tint-rgb),0.05)' }}>
                        <td style={{ padding: '12px 8px 12px 12px', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{i + 1}</td>
                        <td style={{ padding: '12px', color: 'var(--accent-primary)', cursor: 'pointer', textDecoration: 'underline' }} onClick={() => { setSelectedUser(reg.user); setUserModalOpen(true); }}>
                          {reg.user.firstName} {reg.user.lastName}
                        </td>
                        <td style={{ padding: '12px' }}>₹{reg.amountToBePaid || 0}</td>
                        <td style={{ padding: '12px', color: 'var(--accent-success)' }}>₹{reg.paidOnline || 0}</td>
                        <td style={{ padding: '12px', color: 'var(--accent-success)' }}>₹{reg.paidCash || 0}</td>
                        <td style={{ padding: '12px', color: left > 0 ? 'var(--accent-danger)' : 'var(--accent-success)' }}>
                          ₹{Math.max(0, left)}
                          {left < 0 && <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>paid ₹{-left} extra</div>}
                        </td>
                        <td style={{ padding: '12px', fontSize: '0.9rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '280px', color: reg.remark ? 'inherit' : 'var(--text-secondary)' }}>{reg.remark || '—'}</td>
                        <td style={{ padding: '12px' }}>
                          {isYatraOwner && (
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <Button variant="default" style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }} onClick={() => { setEditRegData(reg); setRegEditModalOpen(true); }}>Edit Details</Button>
                              <MoreMenu label="More registration actions" items={[
                                { label: 'Delete registration', danger: true, onClick: () => setRegToDelete(reg) }
                              ]} />
                            </div>
                          )}
                        </td>
                      </tr>
                    )})}
                  </tbody>
                </table></div>
              </div>
            )}

            {activeTab === 'requests' && isYatraOwner && (
              <div>
                <h2 style={{ marginBottom: '16px' }}>Enrollment Requests</h2>
                {requests.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', gap: '20px' }}>
                    {requests.map(reg => (
                      <Card key={reg._id} style={{ padding: '16px' }}>
                        <p><strong>Participant:</strong> <span style={{ cursor: 'pointer', color: 'var(--accent-primary)', textDecoration: 'underline'}} onClick={() => { setSelectedUser(reg.user); setUserModalOpen(true); }}>{reg.user.firstName} {reg.user.lastName}</span></p>
                        <p><strong>Ref ID:</strong> {reg.paymentRefId}</p>
                        {reg.paymentScreenshot && (
                          <div style={{ margin: '12px 0' }}>
                            <a href={getMediaUrl(reg.paymentScreenshot)} target="_blank" rel="noopener noreferrer" style={{ display: 'block' }}>
                              <img src={getImageUrl(reg.paymentScreenshot, 600)} alt="Screenshot" style={{ width: '100%', borderRadius: '8px', cursor: 'pointer', border: '2px solid transparent', transition: 'border 0.2s' }} onMouseOver={e => e.target.style.border = '2px solid var(--accent-primary)'} onMouseOut={e => e.target.style.border = '2px solid transparent'} />
                              <p style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', marginTop: '4px', textAlign: 'center' }}>📎 Click to open full screenshot</p>
                            </a>
                          </div>
                        )}
                        {isYatraOwner && (
                          <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                            <Button variant="primary" onClick={() => handleApproveReg(reg)} style={{ flex: 1 }}>Approve</Button>
                            <Button variant="danger" onClick={() => handleRejectReg(reg)} style={{ flex: 1 }}>Reject</Button>
                          </div>
                        )}
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p>No pending requests.</p>
                )}
              </div>
            )}

            {activeTab === 'reviews' && (
              <div>
                <h2 style={{ marginBottom: '16px' }}>Yatra Reviews</h2>
                {reviews.length > 0 ? (
                  <div style={{ display: 'grid', gap: '16px' }}>
                    {reviews.map(rev => (
                      <Card key={rev._id} style={{ padding: '16px', background: 'rgba(var(--tint-rgb),0.02)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                          <strong>{rev.user.firstName} {rev.user.lastName}</strong>
                          <span style={{ color: 'var(--accent-warning)' }}>{'★'.repeat(rev.rating)}</span>
                        </div>
                        <p>{rev.comment}</p>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p>No reviews yet.</p>
                )}
              </div>
            )}
          </Card>
        </>
      ) : (
        <>
          <div className="tab-row" style={{ display: 'flex', gap: '16px', marginBottom: '24px', flexWrap: 'wrap' }}>
            <Button variant={activeTab === 'reviews' ? 'primary' : 'default'} onClick={() => setActiveTab('reviews')} style={{ width: 'auto' }}>Reviews</Button>
            {/* Seat allotment & itinerary, and services: for participants approved for this yatra (and the Super Admin) */}
            {(myRegStatus?.status === 'Approved' || user?.role === 'SuperAdmin') && (
              <>
                <Button variant={activeTab === 'ticketSheet' ? 'primary' : 'default'} onClick={() => setActiveTab('ticketSheet')} style={{ width: 'auto' }}>Seat Allotment &amp; Itinerary</Button>
                <Button variant={activeTab === 'services' ? 'primary' : 'default'} onClick={() => setActiveTab('services')} style={{ width: 'auto' }}>Services</Button>
              </>
            )}
            {myRegStatus?.status === 'Approved' && (
              <Button variant={activeTab === 'expenseRequests' ? 'primary' : 'default'} onClick={() => setActiveTab('expenseRequests')} style={{ width: 'auto' }}>
                Expense Requests{expenseReqCount > 0 && <span className="tab-count" aria-label={expenseReqCount + ' waiting'}>{expenseReqCount}</span>}
              </Button>
            )}
          </div>
          
          <Card>
            {(myRegStatus?.status === 'Approved' || user?.role === 'SuperAdmin') && (
              <>
                <Kept name="ticketSheet" activeTab={activeTab} loaded={loadedTabs}><TicketSheet yatraId={id} yatraTitle={yatra.title} /></Kept>
                <Kept name="services" activeTab={activeTab} loaded={loadedTabs}><ServiceSheets yatraId={id} yatraTitle={yatra.title} me={user?.id || user?._id} /></Kept>
              </>
            )}
            {myRegStatus?.status === 'Approved' && (
              <Kept name="expenseRequests" activeTab={activeTab} loaded={loadedTabs}><ExpenseRequests yatraId={id} userId={user?.id || user?._id} onCountChange={setExpenseReqCount} /></Kept>
            )}
            {activeTab === 'reviews' && (
              <div>
                <h2 style={{ marginBottom: '16px' }}>Yatra Reviews</h2>
                
                {/* Participant can add review ONLY if yatra is Completed and they're approved */}
                {yatra.status?.toLowerCase() === 'completed' && myRegStatus?.status === 'Approved' && (
                  <form onSubmit={myExistingReview ? handleUpdateReview : handleAddReview} style={{ marginBottom: '24px', padding: '16px', background: 'rgba(var(--tint-rgb),0.05)', borderRadius: '8px' }}>
                    <h3 style={{ marginBottom: '12px' }}>{myExistingReview ? 'Edit Your Review' : 'Leave a Review'}</h3>
                    <div style={{ marginBottom: '12px' }}>
                      <label style={{ display: 'block', marginBottom: '4px' }}>Rating (1-5)</label>
                      <input type="number" min="1" max="5" className="input-field" value={newReview.rating} onChange={e => setNewReview({...newReview, rating: Number(e.target.value)})} required />
                    </div>
                    <div style={{ marginBottom: '16px' }}>
                      <label style={{ display: 'block', marginBottom: '4px' }}>Comment</label>
                      <textarea className="input-field" value={newReview.comment} onChange={e => setNewReview({...newReview, comment: e.target.value})} required />
                    </div>
                    <Button type="submit">{myExistingReview ? 'Update Review' : 'Submit Review'}</Button>
                  </form>
                )}

                {reviews.length > 0 ? (
                  <div style={{ display: 'grid', gap: '16px' }}>
                    {reviews.map(rev => (
                      <Card key={rev._id} style={{ padding: '16px', background: 'rgba(var(--tint-rgb),0.02)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                          <strong>{rev.user.firstName} {rev.user.lastName}</strong>
                          <span style={{ color: 'var(--accent-warning)' }}>{'★'.repeat(rev.rating)}</span>
                        </div>
                        <p>{rev.comment}</p>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p>No reviews yet.</p>
                )}
              </div>
            )}
          </Card>
        </>
      )}
      </div>

      {/* Ticket Modal */}
      {isTicketModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div className="animate-fade-in" style={{ width: '100%', maxWidth: '500px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '16px' }}>Add Ticket</h2>
            <form onSubmit={handleAddTicket}>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Name (who booked)</label>
                <input type="text" className="input-field" value={newTicket.name} onChange={e => setNewTicket({...newTicket, name: e.target.value})} required />
              </div>
              <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>From</label>
                  <input type="text" className="input-field" value={newTicket.from} onChange={e => setNewTicket({...newTicket, from: e.target.value})} placeholder="From the PDF" />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>To</label>
                  <input type="text" className="input-field" value={newTicket.to} onChange={e => setNewTicket({...newTicket, to: e.target.value})} placeholder="From the PDF" />
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Payment By (name of person)</label>
                <input type="text" className="input-field" value={newTicket.paymentBy} onChange={e => setNewTicket({...newTicket, paymentBy: e.target.value})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Ticket File</label>
                <input type="file" className="input-field" accept="application/pdf,image/*" onChange={e => setNewTicket({...newTicket, ticketFile: e.target.files[0]})} required />
                <p style={{ fontSize: '0.8rem', marginTop: '4px' }}>Upload the IRCTC e-ticket PDF: the train, names and seats are read from it for Seat Allotment. From and To are filled in from it if you leave them empty.</p>
              </div>
              <div style={{ marginBottom: '24px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Ticket Cancellation File (optional)</label>
                <input type="file" className="input-field" onChange={e => setNewTicket({...newTicket, ticketCancellationFile: e.target.files[0]})} />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button variant="default" onClick={() => setTicketModalOpen(false)} disabled={ticketSaving} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
                <Button type="submit" variant="primary" style={{ flex: 1 }} disabled={ticketSaving}>{ticketSaving ? 'Reading tickets…' : 'Save Ticket'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Ticket Modal */}
      {isEditTicketModalOpen && editTicketData && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div className="animate-fade-in" style={{ width: '100%', maxWidth: '500px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '16px' }}>Edit Ticket</h2>
            <form onSubmit={handleEditTicketSubmit}>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Name (who booked)</label>
                <input type="text" className="input-field" value={editTicketData.name} onChange={e => setEditTicketData({...editTicketData, name: e.target.value})} required />
              </div>
              <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>From</label>
                  <input type="text" className="input-field" value={editTicketData.from} onChange={e => setEditTicketData({...editTicketData, from: e.target.value})} required />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>To</label>
                  <input type="text" className="input-field" value={editTicketData.to} onChange={e => setEditTicketData({...editTicketData, to: e.target.value})} required />
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Payment By (name of person)</label>
                <input type="text" className="input-field" value={editTicketData.paymentBy} onChange={e => setEditTicketData({...editTicketData, paymentBy: e.target.value})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Update Ticket File (optional)</label>
                <input type="file" className="input-field" onChange={e => setEditTicketData({...editTicketData, newTicketFile: e.target.files[0]})} />
              </div>
              <div style={{ marginBottom: '24px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Update Cancellation File (optional)</label>
                <input type="file" className="input-field" onChange={e => setEditTicketData({...editTicketData, newTicketCancellationFile: e.target.files[0]})} />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button variant="default" onClick={() => setEditTicketModalOpen(false)} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Registration Details Modal */}
      {isRegEditModalOpen && editRegData && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div className="animate-fade-in" style={{ width: '100%', maxWidth: '500px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '16px' }}>Edit Registration Details</h2>
            <form onSubmit={handleUpdateRegDetails}>
              <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>First Name</label>
                  <input type="text" className="input-field" value={editRegData.firstName || editRegData.user.firstName} onChange={e => setEditRegData({...editRegData, firstName: e.target.value})} required />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Last Name</label>
                  <input type="text" className="input-field" value={editRegData.lastName || editRegData.user.lastName} onChange={e => setEditRegData({...editRegData, lastName: e.target.value})} required />
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Amount To Be Paid (₹)</label>
                <input type="number" className="input-field" value={editRegData.amountToBePaid || 0} onChange={e => setEditRegData({...editRegData, amountToBePaid: Number(e.target.value)})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Paid Online (₹)</label>
                <input type="number" className="input-field" value={editRegData.paidOnline || 0} onChange={e => setEditRegData({...editRegData, paidOnline: Number(e.target.value)})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Paid Cash (₹)</label>
                <input type="number" className="input-field" value={editRegData.paidCash || 0} onChange={e => setEditRegData({...editRegData, paidCash: Number(e.target.value)})} required />
              </div>
              <div style={{ marginBottom: '24px' }}>
                <label htmlFor="reg-remark" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Remark (seen only by managers)</label>
                <textarea id="reg-remark" className="input-field" rows={3} maxLength={500} value={editRegData.remark || ''} onChange={e => setEditRegData({...editRegData, remark: e.target.value})} placeholder="e.g. Pays the rest on arrival; vegetarian meals" style={{ resize: 'vertical' }} />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button variant="default" onClick={() => setRegEditModalOpen(false)} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* User Details Modal */}
      {isUserModalOpen && selectedUser && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div className="animate-fade-in" style={{ width: '100%', maxWidth: '400px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '16px' }}>User Details</h2>
            <div style={{ marginBottom: '24px' }}>
              <p><strong>Name:</strong> {selectedUser.firstName} {selectedUser.lastName}</p>
              <p><strong>Email:</strong> {selectedUser.email}</p>
              {selectedUser.phone && <p><strong>Phone:</strong> {selectedUser.phone}</p>}
              {selectedUser.phoneNumber && <p><strong>Phone:</strong> {selectedUser.phoneNumber}</p>}
              {selectedUser.gender && <p><strong>Gender:</strong> {selectedUser.gender}</p>}
              {selectedUser.centreId?.name && <p><strong>Centre:</strong> {selectedUser.centreId.name}</p>}
              {selectedUser.aadharCard?.uploadedAt && (user?.role === 'Admin' || user?.role === 'SuperAdmin') && <p><AadharCardLink userId={selectedUser._id} /></p>}
              {selectedUser.role && <p><strong>Role:</strong> {selectedUser.role}</p>}
              {selectedUser.verificationStatus && <p><strong>Verification:</strong> {selectedUser.verificationStatus}</p>}
              {selectedUser.status && <p><strong>Status:</strong> {selectedUser.status}</p>}
            </div>
            <Button variant="default" onClick={() => setUserModalOpen(false)} style={{ width: '100%', background: 'rgba(var(--tint-rgb),0.1)' }}>Close</Button>
          </div>
        </div>
      )}

       {isManagersOpen && (
         <YatraManagersModal yatraId={id} onClose={() => setManagersOpen(false)} onChanged={refreshYatra} />
       )}

       {/* Enroll Modal */}
       {isEnrollModalOpen && (
         <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
           <div className="animate-fade-in" style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
             <h2 style={{ marginBottom: '16px' }}>Enroll in Yatra</h2>

            {/* Payment Info Section */}
            <div style={{ marginBottom: '20px', background: 'rgba(99,102,241,0.1)', padding: '16px', borderRadius: '10px', border: '1px solid rgba(99,102,241,0.2)' }}>
              <p style={{ fontWeight: '600', marginBottom: '12px', fontSize: '1rem' }}>💳 Payment Details</p>
              <p style={{ margin: '0 0 8px' }}><strong>Registration Fee:</strong> ₹{yatra.registrationFee}</p>

              {yatra.upiId && (
                <div style={{ margin: '8px 0', padding: '10px', background: 'rgba(var(--tint-rgb),0.05)', borderRadius: '8px' }}>
                  <p style={{ margin: 0, fontSize: '0.9rem' }}><strong>UPI ID:</strong> <span style={{ color: 'var(--accent-primary)', fontFamily: 'monospace', fontSize: '1rem', userSelect: 'all' }}>{yatra.upiId}</span></p>
                </div>
              )}
              {yatra.qrCode && (
                <div style={{ margin: '12px 0', textAlign: 'center' }}>
                  <p style={{ marginBottom: '8px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Scan QR Code to pay:</p>
                  <img src={getMediaUrl(yatra.qrCode)} alt="Payment QR Code" style={{ maxWidth: '220px', borderRadius: '8px', border: '2px solid rgba(var(--tint-rgb),0.1)' }} />
                </div>
              )}
            </div>
            
            <form onSubmit={handleEnrollSubmit}>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Payment Reference ID (Txn ID)</label>
                <input type="text" className="input-field" value={enrollData.paymentRefId} onChange={e => setEnrollData({...enrollData, paymentRefId: e.target.value})} required />
              </div>
              <div style={{ marginBottom: '24px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Payment Screenshot</label>
                <input type="file" accept="image/*" className="input-field" onChange={e => setEnrollData({...enrollData, paymentScreenshot: e.target.files[0]})} required />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button variant="default" onClick={() => setEnrollModalOpen(false)} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>Submit Enrollment</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Yatra Modal */}
      {isEditYatraModalOpen && editYatraData && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div className="animate-fade-in" style={{ width: '100%', maxWidth: '560px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '16px' }}>Edit Yatra Details</h2>
            <form onSubmit={handleEditYatraSubmit}>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Title</label>
                <input type="text" className="input-field" value={editYatraData.title} onChange={e => setEditYatraData({...editYatraData, title: e.target.value})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Destination</label>
                <input type="text" className="input-field" value={editYatraData.destination} onChange={e => setEditYatraData({...editYatraData, destination: e.target.value})} required />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Description</label>
                <textarea className="input-field" value={editYatraData.description} onChange={e => setEditYatraData({...editYatraData, description: e.target.value})} rows={3} required />
              </div>
              <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Start Date</label>
                  <input type="date" className="input-field" value={editYatraData.startDate} onChange={e => setEditYatraData({...editYatraData, startDate: e.target.value})} required />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>End Date</label>
                  <input type="date" className="input-field" value={editYatraData.endDate} onChange={e => setEditYatraData({...editYatraData, endDate: e.target.value})} required />
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Registration Fee (₹)</label>
                <input type="number" className="input-field" value={editYatraData.registrationFee} onChange={e => setEditYatraData({...editYatraData, registrationFee: Number(e.target.value)})} required />
              </div>

              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>UPI ID (optional)</label>
                <input type="text" className="input-field" value={editYatraData.upiId || ''} onChange={e => setEditYatraData({...editYatraData, upiId: e.target.value})} />
              </div>
              <VisibilityPicker value={editYatraData.visibility} onChange={(visibility) => setEditYatraData({ ...editYatraData, visibility })} ownCentreId={(yatra.centre?._id || yatra.centre) || yatra.createdBy?.centreId || userCentreId(user)} />
              {cropperImageSrc ? (
                <div style={{ marginBottom: '12px', background: 'var(--inset-bg)', padding: '12px', borderRadius: '8px' }}>
                  <p style={{ fontSize: '0.85rem', marginBottom: '8px', color: 'var(--text-secondary)' }}>Crop your thumbnail image:</p>
                  <ImageCropper
                    aspect={YATRA_CARD_ASPECT}
                    imageSrc={cropperImageSrc}
                    onCrop={(blob) => {
                      setEditYatraData({...editYatraData, newThumbnail: blob});
                      setCropperImageSrc(null);
                    }}
                    onCancel={() => setCropperImageSrc(null)}
                  />
                </div>
              ) : (
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Update Thumbnail (optional)</label>
                  {editYatraData.newThumbnail && <p style={{ fontSize: '0.85rem', color: 'var(--accent-success)', marginBottom: '4px' }}>✅ Thumbnail selected and cropped successfully</p>}
                  <input type="file" accept="image/*" className="input-field" onChange={handleFileSelect} />
                </div>
              )}
              <div style={{ marginBottom: '24px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Update QR Code (optional)</label>
                <input type="file" accept="image/*" className="input-field" onChange={e => setEditYatraData({...editYatraData, newQrCode: e.target.files[0]})} />
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button variant="default" onClick={() => setEditYatraModalOpen(false)} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

export default YatraDetails;
