from datetime import datetime
import pytz

IST = pytz.timezone("Asia/Kolkata")

def get_current_time():
    now = datetime.now(IST)
    return now.strftime("%I:%M %p IST")

def get_current_date():
    now = datetime.now(IST)
    return now.strftime("%B %d, %Y")

def get_current_day():
    now = datetime.now(IST)
    return now.strftime("%A")

def get_current_year():
    now = datetime.now(IST)
    return now.strftime("%Y")
