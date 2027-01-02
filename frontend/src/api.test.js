import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, apiBaseUrl } from './api.js';

const jsonResponse = (payload, { ok = true, status = 200 } = {}) => ({
  ok,
  status,
  json: async () => payload,
});

describe('CampusConnect API client', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ok: true })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the configured API base and reads events and user profiles', async () => {
    await api.events();
    await api.users();

    expect(new URL(apiBaseUrl).protocol).toMatch(/^https?:$/);
    expect(apiBaseUrl).not.toMatch(/\/$/);
    expect(fetch).toHaveBeenNthCalledWith(1, `${apiBaseUrl}/api/events`, { headers: {} });
    expect(fetch).toHaveBeenNthCalledWith(2, `${apiBaseUrl}/api/users`, { headers: {} });
  });

  it('encodes IDs and uses the student and organizer GET routes', async () => {
    await api.myRegistrations('student/one');
    await api.eventRegistrations('event one', 'organizer/one');

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${apiBaseUrl}/api/me/registrations?user_id=student%2Fone`,
      { headers: {} },
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${apiBaseUrl}/api/events/event%20one/registrations?organizer_id=organizer%2Fone`,
      { headers: {} },
    );
  });

  it('sends JSON for registration and event create/update requests', async () => {
    const event = { organizer_id: 'organizer-1', title: 'Workshop', capacity: 12, status: 'open' };
    await api.register('student-1', 'event-1');
    await api.createEvent(event);
    await api.updateEvent('event-1', event);

    expect(fetch).toHaveBeenNthCalledWith(1, `${apiBaseUrl}/api/registrations`, {
      method: 'POST',
      body: JSON.stringify({ user_id: 'student-1', event_id: 'event-1' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(fetch).toHaveBeenNthCalledWith(2, `${apiBaseUrl}/api/events`, {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(fetch).toHaveBeenNthCalledWith(3, `${apiBaseUrl}/api/events/event-1`, {
      method: 'PATCH',
      body: JSON.stringify(event),
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('uses DELETE routes for student cancellation and organizer event deletion', async () => {
    await api.deregister('student-1', 'registration-1');
    await api.deleteEvent('event-1', 'organizer-1');

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${apiBaseUrl}/api/registrations/registration-1?user_id=student-1`,
      { method: 'DELETE', headers: {} },
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${apiBaseUrl}/api/events/event-1?organizer_id=organizer-1`,
      { method: 'DELETE', headers: {} },
    );
  });

  it('surfaces API errors and gives a useful connection error', async () => {
    fetch.mockResolvedValueOnce(jsonResponse({ error: 'Event is at capacity' }, { ok: false, status: 409 }));
    await expect(api.register('student-1', 'event-1')).rejects.toThrow('Event is at capacity');

    fetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
    await expect(api.events()).rejects.toThrow('Could not reach CampusConnect. Check your connection or the API URL.');
  });
});
