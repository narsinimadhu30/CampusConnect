import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Compass,
  DoorOpen,
  Edit3,
  GraduationCap,
  LayoutDashboard,
  LoaderCircle,
  MapPin,
  Menu,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Ticket,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { api, apiBaseUrl } from './api.js';

const ROLE_KEY = 'campusconnect.role';
const USER_KEY = 'campusconnect.user';
const REFRESH_MS = 15000;

function savedRole() {
  return localStorage.getItem(ROLE_KEY) === 'organizer' ? 'organizer' : 'student';
}

function roleForUser(role) {
  return role === 'student' ? 'attendee' : 'organizer';
}

function countFor(event) {
  return Number(event.registration_count ?? 0);
}

function capacityFor(event) {
  return event.capacity == null ? null : Number(event.capacity);
}

function isFull(event) {
  const capacity = capacityFor(event);
  return capacity !== null && countFor(event) >= capacity;
}

function seatsLeft(event) {
  const capacity = capacityFor(event);
  return capacity === null ? null : Math.max(capacity - countFor(event), 0);
}

function personName(user) {
  if (!user) return 'Choose a profile';
  return user.email || user.id;
}

function displayRole(role) {
  return role === 'organizer' ? 'Organizer' : 'Student';
}

function App() {
  const [role, setRole] = useState(savedRole);
  const [users, setUsers] = useState([]);
  const [activeUserId, setActiveUserId] = useState(() => localStorage.getItem(USER_KEY) || '');
  const [events, setEvents] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [page, setPage] = useState('overview');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState('');
  const [modal, setModal] = useState(null);
  const [applicants, setApplicants] = useState([]);
  const [applicantsLoading, setApplicantsLoading] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const activeUser = users.find((user) => user.id === activeUserId) || null;
  const roleUsers = useMemo(
    () => users.filter((user) => (user.role || '').toLowerCase() === roleForUser(role)),
    [users, role],
  );
  const ownedEvents = useMemo(
    () => events.filter((event) => event.organizer_id === activeUserId),
    [events, activeUserId],
  );

  const refreshData = useCallback(async (silent = false) => {
    if (silent) setSyncing(true);
    else setLoading(true);
    try {
      const [nextEvents, nextUsers] = await Promise.all([api.events(), api.users()]);
      const usersList = Array.isArray(nextUsers) ? nextUsers : [];
      const eventList = Array.isArray(nextEvents) ? nextEvents : [];
      setUsers(usersList);
      setEvents(eventList.map((event) => ({
        ...event,
        organizer_email: usersList.find((user) => user.id === event.organizer_id)?.email || '',
      })));

      const currentRole = localStorage.getItem(ROLE_KEY) === 'organizer' ? 'organizer' : 'student';
      const validUsers = nextUsers.filter((user) => (user.role || '').toLowerCase() === roleForUser(currentRole));
      const currentId = localStorage.getItem(USER_KEY) || activeUserId;
      const selected = validUsers.find((user) => user.id === currentId) || validUsers[0] || null;
      if (selected) {
        if (selected.id !== currentId) {
          setActiveUserId(selected.id);
          localStorage.setItem(USER_KEY, selected.id);
        }
        if (currentRole === 'student') {
          const nextRegistrations = await api.myRegistrations(selected.id);
          setRegistrations(Array.isArray(nextRegistrations) ? nextRegistrations : []);
        } else {
          setRegistrations([]);
        }
      } else {
        setRegistrations([]);
      }
      setLoadError('');
      return { ok: true };
    } catch (error) {
      const message = error.message || 'Could not load CampusConnect data.';
      if (!silent || events.length === 0) setLoadError(message);
      return { ok: false, error: message };
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, [activeUserId, events.length]);

  const handleManualRefresh = async () => {
    const result = await refreshData(true);
    setNotice(result.ok
      ? { type: 'success', message: 'Campus data refreshed.' }
      : { type: 'error', message: `Could not refresh data: ${result.error}` });
  };

  useEffect(() => {
    refreshData();
    const intervalId = window.setInterval(() => refreshData(true), REFRESH_MS);
    const onFocus = () => refreshData(true);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshData]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(id);
  }, [notice]);

  const changeRole = (nextRole) => {
    setRole(nextRole);
    localStorage.setItem(ROLE_KEY, nextRole);
    const nextUser = users.find((user) => (user.role || '').toLowerCase() === roleForUser(nextRole));
    if (nextUser) {
      setActiveUserId(nextUser.id);
      localStorage.setItem(USER_KEY, nextUser.id);
    }
    setPage('overview');
    setMobileNavOpen(false);
  };

  const changeUser = (id) => {
    setActiveUserId(id);
    localStorage.setItem(USER_KEY, id);
  };

  const runAction = async (key, action, successMessage) => {
    if (pending) return false;
    setPending(key);
    try {
      await action();
      setNotice({ type: 'success', message: successMessage });
      await refreshData(true);
      return true;
    } catch (error) {
      setNotice({ type: 'error', message: error.message || 'The action could not be completed.' });
      return false;
    } finally {
      setPending('');
    }
  };

  const register = (event) => {
    if (!activeUser) {
      setNotice({ type: 'error', message: 'Choose a student profile before registering.' });
      return;
    }
    runAction(`register-${event.id}`, () => api.register(activeUser.id, event.id), 'You are registered.');
  };

  const deregister = (event, registrationId = null) => {
    if (!activeUser) return;
    if (!window.confirm(`Cancel your registration for “${event.title}”?`)) return;
    const registration = registrations.find((row) => row.event_id === event.id && row.user_id === activeUser.id);
    const targetId = registrationId || registration?.id;
    if (!targetId) {
      refreshData(true);
      setNotice({ type: 'error', message: 'Could not find this registration for the selected student profile. Refresh the page and check the selected profile.' });
      return;
    }
    runAction(`deregister-${event.id}`, async () => {
      await api.deregister(activeUser.id, targetId);
      // Reflect the confirmed deletion immediately. The follow-up refresh can
      // fail independently, so it must not leave a stale Registered button.
      setRegistrations((current) => current.filter((row) => row.id !== targetId));
    }, 'Registration cancelled.');
  };

  const saveEvent = (eventId, values) => {
    if (!activeUser) return;
    const eventData = { ...values, organizer_id: activeUser.id };
    runAction(
      eventId ? `event-${eventId}` : 'event-new',
      () => eventId ? api.updateEvent(eventId, eventData) : api.createEvent(eventData),
      eventId ? 'Event updated.' : 'Event published.',
    ).then((success) => { if (success) setModal(null); });
  };

  const toggleEventStatus = (event) => {
    const nextStatus = event.status === 'closed' ? 'open' : 'closed';
    runAction(
      `event-${event.id}`,
      () => api.updateEvent(event.id, {
        organizer_id: activeUser.id,
        title: event.title,
        capacity: capacityFor(event),
        status: nextStatus,
      }),
      nextStatus === 'closed' ? 'Registration closed.' : 'Registration reopened.',
    );
  };

  const deleteEvent = (event) => {
    if (!window.confirm(`Delete “${event.title}” and its registrations? This cannot be undone.`)) return;
    runAction(
      `event-${event.id}`,
      () => api.deleteEvent(event.id, activeUser.id),
      'Event deleted.',
    );
  };

  const showApplicants = async (event) => {
    setApplicants([]);
    setApplicantsLoading(true);
    setModal({ type: 'applicants', event });
    try {
      const rows = await api.eventRegistrations(event.id, activeUser.id);
      setApplicants(Array.isArray(rows) ? rows : []);
    } catch (error) {
      setNotice({ type: 'error', message: error.message || 'Could not load the registered students.' });
    } finally {
      setApplicantsLoading(false);
    }
  };

  const filteredEvents = useMemo(() => {
    const term = search.trim().toLowerCase();
    const source = role === 'organizer' && page === 'manage' ? ownedEvents : events;
    if (!term) return source;
    return source.filter((event) => `${event.title} ${event.status}`.toLowerCase().includes(term));
  }, [events, ownedEvents, page, role, search]);

  const registeredIds = useMemo(() => new Set(registrations.map((registration) => registration.event_id)), [registrations]);
  const openCount = events.filter((event) => event.status === 'open' && !isFull(event)).length;
  const seatsAvailable = events.reduce((total, event) => total + (event.status === 'open' ? (seatsLeft(event) ?? 0) : 0), 0);
  const mostPopular = [...events].sort((a, b) => countFor(b) - countFor(a)).slice(0, 3);
  const currentModalEvent = modal?.event ? (events.find((event) => event.id === modal.event.id) || modal.event) : null;

  const navItems = role === 'student'
    ? [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'explore', label: 'Explore Events', icon: Compass },
      { id: 'registrations', label: 'My Registrations', icon: Ticket, count: registrations.length },
    ]
    : [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'manage', label: 'Manage Events', icon: CalendarDays },
    ];

  const goTo = (nextPage) => {
    setPage(nextPage);
    setMobileNavOpen(false);
    setSearch('');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <button className="icon-button mobile-menu" onClick={() => setMobileNavOpen((open) => !open)} aria-label="Toggle navigation">
            {mobileNavOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
          <a className="brand" href="#overview" onClick={(event) => { event.preventDefault(); goTo('overview'); }}>
            <span className="brand-mark"><CalendarDays size={20} strokeWidth={2.2} /></span>
            <span className="brand-copy"><strong>CampusConnect</strong><small>University Events</small></span>
          </a>
        </div>

        <label className="global-search">
          <Search size={18} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search campus events..." aria-label="Search campus events" />
          {search && <button type="button" className="clear-search" onClick={() => setSearch('')} aria-label="Clear search"><X size={15} /></button>}
        </label>

        <div className="top-actions">
          <span className={`sync-state ${syncing ? 'is-syncing' : ''}`} title={`Refreshes every ${REFRESH_MS / 1000} seconds`}>
            <span className="live-dot" />{syncing ? 'Syncing' : 'Live'}
          </span>
          <button className="icon-button notification-button" title="Automatic updates are on" aria-label="Automatic updates are on"><Bell size={18} /><span className="notification-dot" /></button>
          <div className="role-select-group">
            <div className="role-switch" aria-label="Switch dashboard role">
              <button className={role === 'student' ? 'selected' : ''} onClick={() => changeRole('student')}><GraduationCap size={16} /><span>Student</span></button>
              <button className={role === 'organizer' ? 'selected' : ''} onClick={() => changeRole('organizer')}><Users size={16} /><span>Organizer</span></button>
            </div>
            <label className="profile-select-wrap">
              <span className="sr-only">Select {role} profile</span>
              <select value={activeUserId} onChange={(event) => changeUser(event.target.value)} disabled={roleUsers.length === 0}>
                {roleUsers.length === 0 ? <option value="">No {role} profiles</option> : roleUsers.map((user) => <option key={user.id} value={user.id}>{personName(user)}</option>)}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
        </div>
      </header>

      {mobileNavOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="workspace-chip">
          <span className="workspace-dot" />
          <span>{role === 'student' ? 'Student' : 'Organizer'} workspace</span>
          <span className="active-pill">Active</span>
        </div>
        <label className="sidebar-profile"><span>Current profile</span><select value={activeUserId} onChange={(event) => changeUser(event.target.value)} disabled={roleUsers.length === 0}>{roleUsers.length === 0 ? <option value="">No {role} profiles</option> : roleUsers.map((user) => <option key={user.id} value={user.id}>{personName(user)}</option>)}</select></label>
        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map(({ id, label, icon: Icon, count }) => (
            <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => goTo(id)}>
              <Icon size={18} strokeWidth={2} />
              <span>{label}</span>
              {typeof count === 'number' && <span className="nav-count">{count}</span>}
            </button>
          ))}
          <div className="nav-divider" />
          <button className="nav-item subtle" onClick={handleManualRefresh} disabled={syncing} aria-busy={syncing}>
            {syncing ? <LoaderCircle size={18} className="spin" /> : <Activity size={18} />}
            <span>{syncing ? 'Refreshing…' : 'Refresh data'}</span>
          </button>
        </nav>
        <div className="sidebar-spacer" />
        <div className="term-card">
          <span className="term-icon"><ShieldCheck size={17} /></span>
          <strong>Campus access</strong>
          <p>Switch between live student and organizer profiles without signing in.</p>
        </div>
        <div className="sidebar-footer"><span className="api-status" /><span>Connected to Supabase</span><CircleHelp size={15} /></div>
      </aside>

      <main className="main-content">
        <div className="content-wrap">
          {loadError && <div className="error-banner"><XCircle size={18} /><span>{loadError}</span><button onClick={() => refreshData()}>Retry</button></div>}
          {loading && events.length === 0 ? <LoadingState /> : (
            <>
              <div className="announcement">
                <div className="announcement-copy"><span className="announcement-icon"><Activity size={17} /></span><span><strong>{events.length}</strong> live campus events · synced with the database</span></div>
                <button onClick={() => goTo(role === 'student' ? 'explore' : 'manage')}>{role === 'student' ? 'Explore events' : 'Manage events'}<ChevronRight size={15} /></button>
              </div>

              {page === 'overview' && (
                <Overview
                  role={role}
                  user={activeUser}
                  events={events}
                  registrations={registrations}
                  openCount={openCount}
                  seatsAvailable={seatsAvailable}
                  mostPopular={mostPopular}
                  registeredIds={registeredIds}
                  pending={pending}
                  onExplore={() => goTo(role === 'student' ? 'explore' : 'manage')}
                  onDetails={(event) => setModal({ type: 'details', event })}
                  onRegister={register}
                  onDeregister={deregister}
                  onManage={() => setModal({ type: 'edit', event: null })}
                />
              )}

              {page === 'explore' && role === 'student' && (
                <section className="page-section">
                  <PageHeading eyebrow="Find your next experience" title="Explore campus events" description="Browse current events and see seat availability before you register." />
                  <div className="section-toolbar"><span>{filteredEvents.length} events</span><span className="toolbar-live"><span className="live-dot" /> Updates every 15 seconds</span></div>
                  {filteredEvents.length ? <EventGrid events={filteredEvents} registeredIds={registeredIds} activeUser={activeUser} pending={pending} onDetails={(event) => setModal({ type: 'details', event })} onRegister={register} onDeregister={deregister} /> : <EmptyState title="No matching events" detail="Try another search, or check back after organizers publish more events." />}
                </section>
              )}

              {page === 'registrations' && role === 'student' && (
                <section className="page-section">
                  <PageHeading eyebrow="Your campus plans" title="My registrations" description="Your registrations stay in sync with the live event list." />
                  {registrations.length ? <div className="registration-list">{registrations.map((registration) => {
                    const event = events.find((item) => item.id === registration.event_id) || registration.events;
                    if (!event) return null;
                    return <RegistrationRow key={registration.id} registration={registration} event={event} pending={pending} onDetails={() => setModal({ type: 'details', event })} onCancel={() => deregister(event, registration.id)} />;
                  })}</div> : <EmptyState title="No registrations yet" detail="Explore events and register for one to see it here." action="Explore events" onAction={() => goTo('explore')} />}
                </section>
              )}

              {page === 'manage' && role === 'organizer' && (
                <section className="page-section">
                  <PageHeading eyebrow="Organizer workspace" title="Manage your events" description="Publish events, control registration status, and review registered students." action={<button className="primary-button" onClick={() => setModal({ type: 'edit', event: null })} disabled={!activeUser}><Plus size={17} />Create event</button>} />
                  <div className="organizer-summary"><div><span className="summary-icon"><CalendarDays size={18} /></span><span><strong>{ownedEvents.length}</strong><small>Events you manage</small></span></div><div><span className="summary-icon mint"><Users size={18} /></span><span><strong>{ownedEvents.reduce((sum, event) => sum + countFor(event), 0)}</strong><small>Student registrations</small></span></div><div><span className="summary-icon"><DoorOpen size={18} /></span><span><strong>{ownedEvents.filter((event) => event.status === 'open' && !isFull(event)).length}</strong><small>Open for registration</small></span></div></div>
                  <div className="section-toolbar"><span>{filteredEvents.length} events</span><span className="toolbar-live"><span className="live-dot" /> Live counts</span></div>
                  {filteredEvents.length ? <div className="manage-list">{filteredEvents.map((event) => <ManageEventRow key={event.id} event={event} pending={pending} onEdit={() => setModal({ type: 'edit', event })} onStatus={() => toggleEventStatus(event)} onApplicants={() => showApplicants(event)} onDelete={() => deleteEvent(event)} />)}</div> : <EmptyState title={search ? 'No matching events' : 'No events to manage'} detail={search ? 'Try another search.' : 'Create your first event to begin collecting registrations.'} action={!search ? 'Create an event' : null} onAction={() => setModal({ type: 'edit', event: null })} />}
                </section>
              )}
            </>
          )}
          <footer className="main-footer"><span>CampusConnect · Live campus event management</span><span>{apiBaseUrl.replace(/^https?:\/\//, '')}</span></footer>
        </div>
      </main>

      {notice && <div role="status" className={`toast ${notice.type}`}><span className="toast-icon">{notice.type === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}</span>{notice.message}<button onClick={() => setNotice(null)} aria-label="Dismiss notification"><X size={15} /></button></div>}
      {modal?.type === 'edit' && <EventFormModal event={modal.event} saving={Boolean(pending)} onClose={() => setModal(null)} onSave={(values) => saveEvent(modal.event?.id, values)} />}
      {modal?.type === 'details' && currentModalEvent && <EventDetailsModal event={currentModalEvent} organizer={users.find((user) => user.id === currentModalEvent.organizer_id)} registered={registeredIds.has(currentModalEvent.id)} role={role} activeUser={activeUser} pending={pending} onClose={() => setModal(null)} onRegister={() => register(currentModalEvent)} onDeregister={() => deregister(currentModalEvent)} />}
      {modal?.type === 'applicants' && <ApplicantsModal event={modal.event} rows={applicants} loading={applicantsLoading} onClose={() => setModal(null)} />}
    </div>
  );
}

function LoadingState() {
  return <div className="loading-state"><LoaderCircle size={22} className="spin" /><span>Connecting to campus events...</span></div>;
}

function PageHeading({ eyebrow, title, description, action }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action && <div className="heading-action">{action}</div>}</div>;
}

function Overview({ role, user, events, registrations, openCount, seatsAvailable, mostPopular, registeredIds, pending, onExplore, onDetails, onRegister, onDeregister, onManage }) {
  const featured = [...events].sort((a, b) => countFor(b) - countFor(a)).slice(0, 3);
  return (
    <>
      <PageHeading
        eyebrow={role === 'student' ? `Welcome${user?.email ? `, ${user.email.split('@')[0]}` : ''}` : 'Organizer workspace'}
        title={role === 'student' ? 'Discover what’s happening on campus' : 'Bring campus events to life'}
        description={role === 'student' ? 'Find an event, check the live seat count, and make your campus life memorable.' : 'Manage the events you publish and keep an eye on student registrations.'}
        action={role === 'student' ? <button className="primary-button" onClick={onExplore}><Compass size={17} />Browse all events</button> : <button className="primary-button" onClick={onManage}><Plus size={17} />Create event</button>}
      />

      <div className="stats-grid">
        <StatCard label="Campus events" value={events.length} detail="From the live database" icon={CalendarDays} accent="lavender" trend="Live" />
        <StatCard label={role === 'student' ? 'My registrations' : 'Student registrations'} value={role === 'student' ? registrations.length : events.reduce((sum, event) => sum + countFor(event), 0)} detail={role === 'student' ? 'On this student profile' : 'Across all campus events'} icon={Ticket} accent="lavender" />
        <StatCard label="Open events" value={openCount} detail="Accepting registrations" icon={Activity} accent="mint" trend="Open" />
        <StatCard label="Seats available" value={seatsAvailable} detail="Across open events" icon={CheckCircle2} accent="mint" />
      </div>

      <section className="content-section">
        <div className="section-heading"><div><h2>{role === 'student' ? 'Featured campus events' : 'Your event activity'}</h2><p>{role === 'student' ? 'A quick look at events with the most student interest.' : 'The events currently managed by this organizer profile.'}</p></div><button className="text-link" onClick={onExplore}>View all<ChevronRight size={15} /></button></div>
        {featured.length ? <EventGrid events={featured} registeredIds={registeredIds} activeUser={user} pending={pending} registrationEnabled={role === 'student'} onDetails={onDetails} onRegister={onRegister} onDeregister={onDeregister} /> : <EmptyState title="No events published yet" detail="Events added by organizers will show up here as soon as they are saved." />}
      </section>

      <div className="lower-grid">
        <section className="surface-panel trending-panel">
          <div className="panel-heading"><div><h2>Most registered</h2><p>Sorted by the current registration count</p></div><span className="mint-tag">Live count</span></div>
          {mostPopular.length ? <div className="trending-list">{mostPopular.map((event, index) => <button className="trend-row" key={event.id} onClick={() => onDetails(event)}><span className={`trend-rank rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span><span className="trend-info"><strong>{event.title}</strong><small>{countFor(event)} registered{capacityFor(event) != null ? ` · ${seatsLeft(event)} seats left` : ''}</small></span><ArrowUpRight size={17} className="trend-arrow" /></button>)}</div> : <p className="panel-empty">Registration counts will appear here with your events.</p>}
        </section>
        <section className="surface-panel pulse-panel">
          <div className="panel-heading"><div><h2>Campus pulse</h2><p>Current system snapshot</p></div><span className="pulse-icon"><Activity size={18} /></span></div>
          <div className="pulse-item"><span className="pulse-symbol purple"><CalendarDays size={16} /></span><span><strong>{events.length} events loaded</strong><small>Fetched from the Flask API</small></span></div>
          <div className="pulse-item"><span className="pulse-symbol green"><Users size={16} /></span><span><strong>{events.reduce((total, event) => total + countFor(event), 0)} registrations</strong><small>Counted from the registrations table</small></span></div>
          <div className="pulse-item"><span className="pulse-symbol blue"><Activity size={16} /></span><span><strong>Automatic refresh is on</strong><small>Changes sync every 15 seconds</small></span></div>
        </section>
      </div>
    </>
  );
}

function StatCard({ label, value, detail, icon: Icon, accent, trend }) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${accent}`}><Icon size={18} /></span></div><div className="stat-value">{value}</div><div className="stat-bottom"><span>{detail}</span>{trend && <span className="stat-trend"><span className="live-dot" />{trend}</span>}</div></div>;
}

function EventGrid({ events, registeredIds, activeUser, pending, registrationEnabled = true, onDetails, onRegister, onDeregister }) {
  return <div className="event-grid">{events.map((event) => <EventCard key={event.id} event={event} registered={registrationEnabled && registeredIds.has(event.id)} activeUser={activeUser} pending={pending} registrationEnabled={registrationEnabled} onDetails={() => onDetails(event)} onRegister={() => onRegister(event)} onDeregister={() => onDeregister?.(event)} />)}</div>;
}

function EventCard({ event, registered, activeUser, pending, registrationEnabled, onDetails, onRegister, onDeregister }) {
  const capacity = capacityFor(event);
  const count = countFor(event);
  const remaining = seatsLeft(event);
  const full = isFull(event);
  const closed = event.status !== 'open';
  const ratio = capacity ? Math.min(100, Math.round((count / capacity) * 100)) : 0;
  const actionDisabled = Boolean(pending) || !activeUser || (full && !registered) || (closed && !registered);

  return (
    <article className="event-card">
      <button className="event-art" onClick={onDetails} aria-label={`View details for ${event.title}`}>
        <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /><span className="art-symbol"><CalendarDays size={30} /></span>
        <span className={`status-chip ${closed ? 'status-closed' : full ? 'status-full' : 'status-open'}`}><span />{closed ? 'Closed' : full ? 'Full' : 'Open'}</span>
        <span className="art-count"><Users size={14} />{count}</span>
      </button>
      <div className="event-card-body">
        <button className="event-title-button" onClick={onDetails}><h3>{event.title}</h3></button>
        <div className="event-meta"><span><Users size={15} />{event.organizer_email || 'Campus organizer'}</span><span><MapPin size={15} />Campus event</span></div>
        <div className="capacity-block">
          <div className="capacity-label"><strong>{capacity == null ? `${count} registered` : `${count} / ${capacity} seats`}</strong><span>{capacity == null ? 'No limit set' : `${remaining} remaining`}</span></div>
          {capacity != null && <div className="capacity-track"><span className={ratio >= 85 ? 'capacity-warn' : ''} style={{ width: `${ratio}%` }} /></div>}
        </div>
      </div>
      <div className="event-card-actions"><button className="secondary-button" onClick={onDetails}>View details</button>{registered ? <button className="registered-button" onClick={onDeregister} disabled={Boolean(pending)}><Check size={16} />Registered</button> : registrationEnabled ? <button className="primary-button card-register" onClick={onRegister} disabled={actionDisabled}>{pending?.includes(event.id) ? <LoaderCircle size={16} className="spin" /> : closed ? <XCircle size={16} /> : full ? <Users size={16} /> : <Plus size={16} />}{closed ? 'Closed' : full ? 'Full' : 'Register'}</button> : <button className="secondary-button card-register" onClick={onDetails}>Organizer view</button>}</div>
    </article>
  );
}

function RegistrationRow({ registration, event, pending, onDetails, onCancel }) {
  return <article className="registration-row"><span className="registration-mark"><Ticket size={20} /></span><div className="registration-main"><h3>{event.title}</h3><p><span className={`inline-status ${event.status === 'open' ? 'is-open' : 'is-closed'}`} />Registration {event.status === 'open' ? 'open' : 'closed'}{event.capacity != null ? ` · ${seatsLeft(event)} seats remaining` : ''}</p><small>Registration ID <code>{registration.id}</code></small></div><div className="registration-actions"><button className="secondary-button" onClick={onDetails}>View event</button><button className="danger-outline" onClick={onCancel} disabled={Boolean(pending)}>{pending?.includes(event.id) ? <LoaderCircle size={15} className="spin" /> : <X size={15} />}Cancel registration</button></div></article>;
}

function ManageEventRow({ event, pending, onEdit, onStatus, onApplicants, onDelete }) {
  const remaining = seatsLeft(event);
  return <article className="manage-row"><span className="manage-art"><CalendarDays size={20} /></span><div className="manage-main"><div className="manage-title-line"><h3>{event.title}</h3><span className={`status-chip small ${event.status === 'closed' ? 'status-closed' : isFull(event) ? 'status-full' : 'status-open'}`}><span />{event.status === 'closed' ? 'Closed' : isFull(event) ? 'Full' : 'Open'}</span></div><p><Users size={14} />{countFor(event)} registered{event.capacity != null ? ` · ${remaining} seats remaining of ${event.capacity}` : ''}</p><div className="manage-bar"><span style={{ width: `${capacityFor(event) ? Math.min(100, countFor(event) / capacityFor(event) * 100) : 0}%` }} /></div></div><div className="manage-actions"><button className="secondary-button" onClick={onApplicants}><Users size={15} />Applicants <b>{countFor(event)}</b></button><button className="icon-action" onClick={onEdit} title="Edit event" aria-label="Edit event"><Edit3 size={16} /></button><button className="icon-action" onClick={onStatus} title={event.status === 'closed' ? 'Open registration' : 'Close registration'} aria-label={event.status === 'closed' ? 'Open registration' : 'Close registration'}>{event.status === 'closed' ? <ArrowUpRight size={16} /> : <DoorOpen size={16} />}</button><button className="icon-action danger" onClick={onDelete} title="Delete event" aria-label="Delete event" disabled={pending === `event-${event.id}`}><X size={16} /></button></div></article>;
}

function EventFormModal({ event, saving, onClose, onSave }) {
  const [title, setTitle] = useState(event?.title || '');
  const [capacity, setCapacity] = useState(event?.capacity ?? 30);
  const [status, setStatus] = useState(event?.status || 'open');
  const [formError, setFormError] = useState('');

  const submit = (submitEvent) => {
    submitEvent.preventDefault();
    const numberCapacity = Number(capacity);
    if (!title.trim()) return setFormError('Add an event title.');
    if (!Number.isInteger(numberCapacity) || numberCapacity < 1) return setFormError('Capacity must be a positive whole number.');
    if (event && numberCapacity < countFor(event)) return setFormError(`Capacity cannot be less than the ${countFor(event)} existing registrations.`);
    setFormError('');
    onSave({ title: title.trim(), capacity: numberCapacity, status });
  };

  return <ModalShell onClose={onClose} labelledBy="event-form-title"><div className="modal-heading"><span className="modal-icon"><CalendarDays size={19} /></span><div><span className="eyebrow">Organizer workspace</span><h2 id="event-form-title">{event ? 'Edit event' : 'Create an event'}</h2><p>Event information is saved to the live database.</p></div><button className="modal-close" onClick={onClose} aria-label="Close dialog"><X size={18} /></button></div>
    <form className="event-form" onSubmit={submit}>
      <label>Event title<input autoFocus maxLength={160} value={title} onChange={(inputEvent) => setTitle(inputEvent.target.value)} placeholder="e.g. Campus design workshop" /></label>
      <div className="form-two-col"><label>Seat capacity<input type="number" min="1" step="1" value={capacity} onChange={(inputEvent) => setCapacity(inputEvent.target.value)} /></label><label>Registration status<select value={status} onChange={(inputEvent) => setStatus(inputEvent.target.value)}><option value="open">Open</option><option value="closed">Closed</option></select></label></div>
      {event && <div className="form-note"><Users size={15} />Current registrations: <strong>{countFor(event)}</strong></div>}
      {formError && <div className="form-error"><XCircle size={16} />{formError}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? <LoaderCircle size={16} className="spin" /> : event ? <Check size={16} /> : <Plus size={16} />}{event ? 'Save changes' : 'Publish event'}</button></div>
    </form>
  </ModalShell>;
}

function EventDetailsModal({ event, organizer, registered, role, activeUser, pending, onClose, onRegister, onDeregister }) {
  const capacity = capacityFor(event);
  const count = countFor(event);
  const closed = event.status !== 'open';
  const full = isFull(event);
  return <ModalShell onClose={onClose} labelledBy="event-detail-title"><div className="detail-hero"><span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /><span className="art-symbol"><CalendarDays size={32} /></span><span className={`status-chip ${closed ? 'status-closed' : full ? 'status-full' : 'status-open'}`}><span />{closed ? 'Registration closed' : full ? 'At capacity' : 'Registration open'}</span></div><div className="detail-body"><span className="eyebrow">Campus event</span><h2 id="event-detail-title">{event.title}</h2><p className="detail-organizer"><Users size={16} />Organized by {organizer?.email || 'Campus organizer'}</p><div className="detail-stats"><div><span>Registered</span><strong>{count}</strong></div><div><span>Capacity</span><strong>{capacity == null ? 'No limit' : capacity}</strong></div><div><span>Seats left</span><strong>{capacity == null ? '—' : seatsLeft(event)}</strong></div></div><div className="detail-progress"><div className="capacity-label"><strong>Live capacity</strong><span>{capacity == null ? `${count} registrations` : `${Math.min(100, Math.round(count / Math.max(capacity, 1) * 100))}% filled`}</span></div>{capacity != null && <div className="capacity-track"><span className={isFull(event) ? 'capacity-warn' : ''} style={{ width: `${Math.min(100, count / Math.max(capacity, 1) * 100)}%` }} /></div>}</div><div className="modal-actions">{role === 'student' && <button className={registered ? 'danger-outline' : 'primary-button'} disabled={!registered && (!activeUser || closed || full || Boolean(pending)) || Boolean(pending)} onClick={registered ? onDeregister : onRegister}>{pending ? <LoaderCircle size={16} className="spin" /> : registered ? <X size={16} /> : <Plus size={16} />}{registered ? 'Cancel registration' : closed ? 'Registration closed' : full ? 'Event full' : 'Register for event'}</button>}<button className="secondary-button" onClick={onClose}>Done</button></div></div></ModalShell>;
}

function ApplicantsModal({ event, rows, loading, onClose }) {
  return <ModalShell onClose={onClose} labelledBy="applicants-title"><div className="modal-heading"><span className="modal-icon mint"><Users size={19} /></span><div><span className="eyebrow">Event roster</span><h2 id="applicants-title">Registered students</h2><p>{event.title}</p></div><button className="modal-close" onClick={onClose} aria-label="Close dialog"><X size={18} /></button></div><div className="applicant-count"><strong>{loading ? '—' : rows.length}</strong><span>registered {rows.length === 1 ? 'student' : 'students'}</span><span className="count-capacity">{event.capacity == null ? 'No seat limit' : `${Math.max(Number(event.capacity) - rows.length, 0)} of ${event.capacity} seats remain`}</span></div>{loading ? <div className="modal-loading"><LoaderCircle size={20} className="spin" />Loading registered students...</div> : rows.length ? <div className="applicant-list">{rows.map((row, index) => <div className="applicant-row" key={row.id || row.user_id}><span className="applicant-avatar">{(row.users?.email || row.user_id || '?').slice(0, 1).toUpperCase()}</span><span className="applicant-info"><strong>{row.users?.email || 'Student profile'}</strong><small>{row.users?.role === 'attendee' ? 'Student' : row.users?.role || 'Student'} · ID {row.user_id}</small></span><span className="applicant-index">{String(index + 1).padStart(2, '0')}</span></div>)}</div> : <EmptyState title="No registrations yet" detail="Students who register will appear here." />}</ModalShell>;
}

function ModalShell({ children, onClose, labelledBy }) {
  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>{children}</section></div>;
}

function EmptyState({ title, detail, action, onAction }) {
  return <div className="empty-state"><span className="empty-icon"><CalendarDays size={21} /></span><h3>{title}</h3><p>{detail}</p>{action && <button className="secondary-button" onClick={onAction}>{action}<ChevronRight size={15} /></button>}</div>;
}

export default App;
