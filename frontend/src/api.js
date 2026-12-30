const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'https://campusconnect-dkgg.onrender.com').replace(/\/+$/, '');

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error('Could not reach CampusConnect. Check your connection or the API URL.');
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error || `Request failed (${response.status})`;
    if (response.status === 404 && path.startsWith('/api/users')) {
      throw new Error('The live backend is missing the new user and event management routes. Deploy the updated backend first.');
    }
    throw new Error(message);
  }
  return payload;
}

const json = (method, body) => ({ method, body: JSON.stringify(body) });

export const api = {
  events: () => request('/api/events'),
  users: () => request('/api/users'),
  myRegistrations: (userId) => request(`/api/me/registrations?user_id=${encodeURIComponent(userId)}`),
  eventRegistrations: (eventId, organizerId) => request(
    `/api/events/${encodeURIComponent(eventId)}/registrations?organizer_id=${encodeURIComponent(organizerId)}`,
  ),
  register: (userId, eventId) => request('/api/registrations', json('POST', { user_id: userId, event_id: eventId })),
  deregister: (userId, registrationId) => request(
    `/api/registrations/${encodeURIComponent(registrationId)}?user_id=${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  ),
  createEvent: (event) => request('/api/events', json('POST', event)),
  updateEvent: (eventId, event) => request(`/api/events/${encodeURIComponent(eventId)}`, json('PATCH', event)),
  deleteEvent: (eventId, organizerId) => request(
    `/api/events/${encodeURIComponent(eventId)}?organizer_id=${encodeURIComponent(organizerId)}`,
    { method: 'DELETE' },
  ),
};

export const apiBaseUrl = API_BASE;
