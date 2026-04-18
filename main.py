from core.session import start_session
from config import APP_NAME

def main():
    print(f"✨ {APP_NAME} starting...\n")
    start_session()

if __name__ == "__main__":
    main()
