from datetime import datetime, timedelta

class SessionState:
    def __init__(self):
        self.active = True
        self.last_interaction = datetime.now()
        self.memory_locked = False

    def update_interaction(self):
        self.last_interaction = datetime.now()

    def lock_memory(self):
        self.memory_locked = True

    def unlock_memory(self):
        self.memory_locked = False

    def is_inactive_for(self, minutes: int) -> bool:
        return datetime.now() - self.last_interaction > timedelta(minutes=minutes)
