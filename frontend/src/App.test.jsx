import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mockedApi = vi.hoisted(() => ({
  events: vi.fn(),
  users: vi.fn(),
  myRegistrations: vi.fn(),
  eventRegistrations: vi.fn(),
  register: vi.fn(),
  deregister: vi.fn(),
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  deleteEvent: vi.fn(),
}));

vi.mock('./api.js', () => ({ api: mockedApi, apiBaseUrl: 'https://api.test' }));

import App from './App.jsx';

function configureMockApi() {
  const state = {
    users: [
      { id: 'student-1', email: 'student@example.test', role: 'attendee' },
      { id: 'student-2', email: 'second@example.test', role: 'attendee' },
      { id: 'organizer-1', email: 'organizer@example.test', role: 'organizer' },
    ],
    events: [
      { id: 'event-1', title: 'Existing workshop', organizer_id: 'organizer-1', capacity: 5, status: 'open' },
    ],
    registrations: [
      { id: 'registration-1', event_id: 'event-1', user_id: 'student-1' },
    ],
  };

  const eventSnapshot = () => state.events.map((event) => ({
    ...event,
    registration_count: state.registrations.filter((registration) => registration.event_id === event.id).length,
  }));
  const registrationSnapshot = (userId) => state.registrations
    .filter((registration) => registration.user_id === userId)
    .map((registration) => ({ ...registration, events: state.events.find((event) => event.id === registration.event_id) }));

  mockedApi.events.mockImplementation(async () => eventSnapshot());
  mockedApi.users.mockImplementation(async () => [...state.users]);
  mockedApi.myRegistrations.mockImplementation(async (userId) => registrationSnapshot(userId));
  mockedApi.eventRegistrations.mockImplementation(async (eventId) => state.registrations
    .filter((registration) => registration.event_id === eventId)
    .map((registration) => ({
      ...registration,
      users: state.users.find((user) => user.id === registration.user_id),
    })));
  mockedApi.register.mockImplementation(async (userId, eventId) => {
    if (state.registrations.some((row) => row.user_id === userId && row.event_id === eventId)) throw new Error('Already registered');
    const event = state.events.find((row) => row.id === eventId);
    if (event.status !== 'open') throw new Error('Registration is closed');
    if (state.registrations.filter((row) => row.event_id === eventId).length >= event.capacity) throw new Error('Event is at capacity');
    const registration = { id: `registration-${state.registrations.length + 1}`, event_id: eventId, user_id: userId };
    state.registrations.push(registration);
    return registration;
  });
  mockedApi.deregister.mockImplementation(async (userId, registrationId) => {
    state.registrations = state.registrations.filter((row) => !(row.user_id === userId && row.id === registrationId));
    return { deleted: true };
  });
  mockedApi.createEvent.mockImplementation(async (event) => {
    const created = { ...event, id: `event-${state.events.length + 1}` };
    state.events.push(created);
    return created;
  });
  mockedApi.updateEvent.mockImplementation(async (eventId, update) => {
    const event = state.events.find((row) => row.id === eventId);
    Object.assign(event, update);
    return event;
  });
  mockedApi.deleteEvent.mockImplementation(async (eventId) => {
    state.events = state.events.filter((event) => event.id !== eventId);
    state.registrations = state.registrations.filter((registration) => registration.event_id !== eventId);
    return { deleted: true };
  });
  return state;
}

beforeEach(() => {
  const storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  });
  localStorage.clear();
  localStorage.setItem('campusconnect.role', 'student');
  localStorage.setItem('campusconnect.user', 'student-1');
  for (const method of Object.values(mockedApi)) method.mockReset();
  configureMockApi();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CampusConnect workflows', () => {
  it('registers, shows the registration, and deregisters a student', async () => {
    const state = configureMockApi();
    state.registrations = [];
    render(<App />);
    expect((await screen.findAllByText('Existing workshop')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(mockedApi.register).toHaveBeenCalledWith('student-1', 'event-1'));
    expect(await screen.findByRole('button', { name: /Registered/ })).toBeTruthy();
    expect(await screen.findByText('1 / 5 seats')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /My Registrations/ }));
    expect(await screen.findByText(/Registration ID/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Cancel registration/ }));
    await waitFor(() => expect(mockedApi.deregister).toHaveBeenCalledWith('student-1', 'registration-1'));
    expect(await screen.findByText('No registrations yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Explore Events/ }));
    expect(await screen.findByText('0 / 5 seats')).toBeTruthy();
  });

  it('switches roles and supports create, edit, close, applicant review, and delete', async () => {
    render(<App />);
    await screen.findAllByText('Existing workshop');

    fireEvent.click(screen.getByRole('button', { name: 'Organizer' }));
    const manageNavigation = await screen.findByRole('button', { name: /Manage Events/ });
    expect(localStorage.getItem('campusconnect.role')).toBe('organizer');
    expect(localStorage.getItem('campusconnect.user')).toBe('organizer-1');
    fireEvent.click(manageNavigation);

    fireEvent.click(screen.getByRole('button', { name: 'Create event' }));
    fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'New studio session' } });
    fireEvent.change(screen.getByLabelText('Seat capacity'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish event' }));
    const newTitle = await screen.findByText('New studio session');
    expect(mockedApi.createEvent).toHaveBeenCalledWith(expect.objectContaining({
      organizer_id: 'organizer-1', title: 'New studio session', capacity: 12, status: 'open',
    }));

    const newRow = newTitle.closest('.manage-row');
    fireEvent.click(within(newRow).getByRole('button', { name: 'Edit event' }));
    fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Updated studio session' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Updated studio session')).toBeTruthy();

    const updatedRow = screen.getByText('Updated studio session').closest('.manage-row');
    fireEvent.click(within(updatedRow).getByRole('button', { name: 'Close registration' }));
    await waitFor(() => expect(mockedApi.updateEvent).toHaveBeenCalledWith('event-2', expect.objectContaining({ status: 'closed' })));
    expect(await within(updatedRow).findByText('Closed')).toBeTruthy();

    const existingRow = screen.getByText('Existing workshop').closest('.manage-row');
    fireEvent.click(within(existingRow).getByRole('button', { name: /Applicants/ }));
    expect(await screen.findByText('student@example.test')).toBeTruthy();

    fireEvent.click(within(updatedRow).getByRole('button', { name: 'Delete event' }));
    await waitFor(() => expect(mockedApi.deleteEvent).toHaveBeenCalledWith('event-2', 'organizer-1'));
    expect(screen.queryByText('Updated studio session')).toBeNull();
  });
});
