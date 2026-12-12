-- Automatic checks must have an end date; existing users stop at the end of their departure window.
ALTER TABLE users ADD COLUMN auto_check_until TEXT;
UPDATE users SET auto_check_until = depart_end;
