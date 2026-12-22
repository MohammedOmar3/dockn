-- When a task was finished. Older finished tasks get the date of their last change, as an estimate.
ALTER TABLE tasks ADD COLUMN completed_at TIMESTAMPTZ;

-- Without this, the backfill would mark every finished task as edited just now.
ALTER TABLE tasks DISABLE TRIGGER trg_tasks_updated_at;
UPDATE tasks SET completed_at = updated_at WHERE status = 'done';
ALTER TABLE tasks ENABLE TRIGGER trg_tasks_updated_at;

CREATE FUNCTION set_task_completed_at()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status <> 'done' THEN
        NEW.completed_at = NULL;
    ELSIF TG_OP = 'INSERT' OR OLD.status <> 'done' THEN
        -- An explicit date wins: undo puts the original one back.
        NEW.completed_at = COALESCE(NEW.completed_at, NOW());
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_tasks_completed_at
    BEFORE INSERT OR UPDATE OF status ON tasks
    FOR EACH ROW EXECUTE FUNCTION set_task_completed_at();

CREATE INDEX idx_tasks_completed_at ON tasks (user_id, completed_at);
