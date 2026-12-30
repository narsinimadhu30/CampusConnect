-- Allow the API's narrowly scoped deregistration function to remove a row
-- when the registrations table's RLS policy does not allow direct DELETE.
-- The function still deletes only the supplied event/user pair.
alter function public.campusconnect_deregister(uuid, uuid) security definer;
