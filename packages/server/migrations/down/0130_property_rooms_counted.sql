-- Takes back 0130_property_rooms_counted: the count of the rooms of a property
-- that lie in areas the caller does not see.
DROP FUNCTION IF EXISTS "property_rooms_out_of_sight"(uuid);
