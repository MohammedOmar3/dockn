-- Tag colours become keys from the design palette instead of free hex values.
UPDATE tags SET color = 'blue' WHERE color NOT IN ('blue', 'amber', 'rose', 'green', 'violet', 'slate');
ALTER TABLE tags ALTER COLUMN color SET DEFAULT 'blue';
