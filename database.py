from sqlmodel import SQLModel, Session, create_engine

DATABASE_URL = "sqlite:///./auction.db"

engine = create_engine(DATABASE_URL, echo=False)


def create_db_and_tables():
    SQLModel.metadata.create_all(engine)


def get_session():
    with Session(engine) as session:
        yield session
