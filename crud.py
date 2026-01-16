from sqlmodel import select, Session
from models import User, Auction, AuctionParticipant, AuctionStatus
from auth import get_password_hash
from datetime import datetime


def get_user_by_username(session: Session, username: str):
    statement = select(User).where(User.username == username)
    return session.exec(statement).first()


def create_user(session: Session, username: str, password: str):
    hashed_password = get_password_hash(password)
    user = User(username=username, hashed_password=hashed_password)
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def create_auction(session: Session, title: str, description: str, creator_id: int):
    auction = Auction(
        title=title,
        description=description,
        creator_id=creator_id,
        status=AuctionStatus.WAITING,
    )
    session.add(auction)
    session.commit()
    session.refresh(auction)
    return auction


def get_auction(session: Session, auction_id: int):
    return session.get(Auction, auction_id)


def get_all_auctions(session: Session):
    statement = select(Auction)
    return session.exec(statement).all()


def join_auction(session: Session, auction_id: int, user_id: int):
    statement = select(AuctionParticipant).where(
        AuctionParticipant.auction_id == auction_id,
        AuctionParticipant.user_id == user_id,
    )
    existing = session.exec(statement).first()

    if existing:
        return existing

    auction = get_auction(session, auction_id)
    if auction.creator_id == user_id:
        return None

    if auction.status != AuctionStatus.WAITING:
        return None

    participant = AuctionParticipant(auction_id=auction_id, user_id=user_id)
    session.add(participant)
    session.commit()
    session.refresh(participant)
    return participant


def check_auction_ready_status(session: Session, auction_id: int):
    auction = get_auction(session, auction_id)
    if not auction:
        return None

    participants = get_auction_participants(session, auction_id)

    if not participants:
        if auction.status != AuctionStatus.WAITING:
            auction.status = AuctionStatus.WAITING
            session.add(auction)
            session.commit()
        return auction

    all_ready = all(p["is_ready"] for p in participants)

    if all_ready:
        if auction.status != AuctionStatus.READY:
            auction.status = AuctionStatus.READY
            session.add(auction)
            session.commit()
    else:
        if auction.status != AuctionStatus.WAITING:
            auction.status = AuctionStatus.WAITING
            session.add(auction)
            session.commit()

    return auction


def toggle_ready_status(session: Session, auction_id: int, user_id: int):
    statement = select(AuctionParticipant).where(
        AuctionParticipant.auction_id == auction_id,
        AuctionParticipant.user_id == user_id,
    )
    participant = session.exec(statement).first()

    if participant:
        auction = get_auction(session, auction_id)
        if auction.status not in [AuctionStatus.WAITING, AuctionStatus.READY]:
            return None, None

        participant.is_ready = not participant.is_ready
        session.add(participant)
        session.commit()
        session.refresh(participant)

        auction = check_auction_ready_status(session, auction_id)

        return participant, auction

    return None, None


def start_auction(session: Session, auction_id: int, creator_id: int):
    auction = get_auction(session, auction_id)

    if auction.creator_id != creator_id:
        return None

    if auction.status != AuctionStatus.READY:
        return None

    participants = get_auction_participants(session, auction_id)
    if not participants:
        return None

    all_ready = all(p["is_ready"] for p in participants)
    if not all_ready:
        return None

    auction.status = AuctionStatus.STARTED
    auction.starts_at = datetime.now()
    session.add(auction)
    session.commit()
    session.refresh(auction)
    return auction


def finish_auction(session: Session, auction_id: int, price: float):
    auction = get_auction(session, auction_id)
    if not auction:
        return None

    auction.status = AuctionStatus.FINISHED
    auction.current_price = price

    session.add(auction)
    session.commit()
    session.refresh(auction)
    return auction


def get_auction_participants(session: Session, auction_id: int):
    statement = select(AuctionParticipant).where(
        AuctionParticipant.auction_id == auction_id
    )
    participants = session.exec(statement).all()

    result = []
    for participant in participants:
        user = session.get(User, participant.user_id)
        if user:
            result.append(
                {
                    "user": user,
                    "is_ready": participant.is_ready,
                    "joined_at": participant.joined_at,
                    "user_id": participant.user_id,
                    "id": participant.id,
                }
            )
    return result


def get_auction_participants_without_creator(
    session: Session, auction_id: int, creator_id: int = None
):
    statement = select(AuctionParticipant).where(
        AuctionParticipant.auction_id == auction_id
    )
    participants = session.exec(statement).all()

    result = []
    for participant in participants:
        user = session.get(User, participant.user_id)
        if user and (creator_id is None or user.id != creator_id):
            result.append(
                {
                    "user": user,
                    "is_ready": participant.is_ready,
                    "joined_at": participant.joined_at,
                    "user_id": participant.user_id,
                    "id": participant.id,
                }
            )
    return result
