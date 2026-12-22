"""All database access goes through SessionLocal, so SQLite can be swapped for
another database by changing only this file."""
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from . import config

engine = create_engine(f"sqlite:///{config.data_dir / 'redpen.db'}",
                       connect_args={"check_same_thread": False, "timeout": 30})


@event.listens_for(engine, "connect")
def _pragmas(conn, _):
    cur = conn.cursor()
    cur.execute("pragma journal_mode=wal")
    cur.execute("pragma foreign_keys=on")
    cur.close()


SessionLocal = sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def upgrade() -> None:
    """Adds columns that newer versions need to a database made by an older one."""
    with engine.begin() as db:
        have = {row[1] for row in db.exec_driver_sql("pragma table_info(quizzes)")}
        if "kind" not in have:
            db.exec_driver_sql("alter table quizzes add column kind varchar not null default 'sheet'")


def get_db():
    with SessionLocal() as db:
        yield db
