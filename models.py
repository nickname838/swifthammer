from sqlmodel import SQLModel, Field, Relationship
from typing import Optional, List
from datetime import datetime
from enum import Enum


class AuctionStatus(str, Enum):
    WAITING = "waiting_for_participants"
    READY = "ready_to_start"
    STARTED = "started"
    FINISHED = "finished"


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True)
    hashed_password: str
    created_at: datetime = Field(default_factory=datetime.now)

    created_auctions: List["Auction"] = Relationship(back_populates="creator")
    auction_participations: List["AuctionParticipant"] = Relationship(
        back_populates="user"
    )


class Auction(SQLModel, table=True):
    __tablename__ = "auctions"

    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    description: str
    current_price: float = Field(default=0.0)
    status: AuctionStatus = Field(
        default=AuctionStatus.WAITING
    )
    created_at: datetime = Field(default_factory=datetime.now)
    starts_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None

    creator_id: int = Field(foreign_key="users.id")

    creator: User = Relationship(back_populates="created_auctions")
    participants: List["AuctionParticipant"] = Relationship(back_populates="auction")


class AuctionParticipant(SQLModel, table=True):
    __tablename__ = "auction_participants"

    id: Optional[int] = Field(default=None, primary_key=True)
    is_ready: bool = Field(default=False)
    joined_at: datetime = Field(default_factory=datetime.now)

    user_id: int = Field(foreign_key="users.id")
    auction_id: int = Field(foreign_key="auctions.id")

    user: User = Relationship(back_populates="auction_participations")
    auction: Auction = Relationship(back_populates="participants")
