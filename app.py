from fastapi import (
    FastAPI,
    Request,
    Depends,
    HTTPException,
    Form,
    WebSocket,
    WebSocketDisconnect,
    Query,
)
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session
import json

from database import create_db_and_tables, get_session
from models import User
from auth import (
    verify_password,
    create_access_token,
    get_current_user,
    get_current_user_from_token,
)
from crud import *
from manager import ConnectionManager

app = FastAPI(title="Аукционный сайт")

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

auction_readiness_state = {}
manager = ConnectionManager()


@app.on_event("startup")
def on_startup():
    create_db_and_tables()


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})


@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request):
    return templates.TemplateResponse("login.html", {"request": request})


@app.get("/register", response_class=HTMLResponse)
async def register_page(request: Request):
    return templates.TemplateResponse("register.html", {"request": request})


@app.get("/auctions", response_class=HTMLResponse)
async def auctions_page(
    request: Request,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
):
    auctions = get_all_auctions(session)
    return templates.TemplateResponse(
        "auctions.html",
        {"request": request, "auctions": auctions, "user": current_user},
    )


@app.get("/auctions/create", response_class=HTMLResponse)
async def create_auction_page(
    request: Request, current_user: User = Depends(get_current_user)
):
    return templates.TemplateResponse(
        "create_auction.html", {"request": request, "user": current_user}
    )


@app.get("/auctions/{auction_id}", response_class=HTMLResponse)
async def auction_detail_page(
    request: Request,
    auction_id: int,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
):
    auction = get_auction(session, auction_id)
    if not auction:
        raise HTTPException(status_code=404, detail="Аукцион не найден")

    participants = get_auction_participants_without_creator(
        session, auction_id, auction.creator_id
    )

    is_participant = any(p["user_id"] == current_user.id for p in participants)
    is_creator = auction.creator_id == current_user.id

    participant_is_ready = False
    if is_participant:
        for p in participants:
            if p["user_id"] == current_user.id:
                participant_is_ready = p["is_ready"]
                break

    token = request.cookies.get("access_token", "")
    if token.startswith("Bearer "):
        token = token[7:]

    return templates.TemplateResponse(
        "auction_detail.html",
        {
            "request": request,
            "auction": auction,
            "participants": participants,
            "is_participant": is_participant,
            "is_creator": is_creator,
            "user": current_user,
            "token": token,
            "participant_is_ready": participant_is_ready,
        },
    )


@app.post("/api/register")
async def register(
    username: str = Form(...),
    password: str = Form(...),
    session: Session = Depends(get_session),
):
    if get_user_by_username(session, username):
        raise HTTPException(status_code=400, detail="Имя пользователя уже существует")

    user = create_user(session, username, password)

    access_token = create_access_token(data={"sub": user.username})

    response = RedirectResponse(url="/auctions", status_code=303)
    response.set_cookie(
        key="access_token",
        value=f"Bearer {access_token}",
        max_age=1800,
    )
    return response


@app.post("/api/login")
async def login(
    username: str = Form(...),
    password: str = Form(...),
    session: Session = Depends(get_session),
):
    user = get_user_by_username(session, username)
    if not user or not verify_password(password, user.hashed_password):
        raise HTTPException(status_code=400, detail="Неверные учетные данные")

    access_token = create_access_token(data={"sub": user.username})

    response = RedirectResponse(url="/auctions", status_code=303)
    response.set_cookie(
        key="access_token",
        value=f"Bearer {access_token}",
        max_age=1800,
    )
    return response


@app.post("/api/auctions/create")
async def create_auction_api(
    title: str = Form(...),
    description: str = Form(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    auction = create_auction(session, title, description, current_user.id)
    return RedirectResponse(url=f"/auctions/{auction.id}", status_code=303)


@app.post("/api/auctions/{auction_id}/join")
async def join_auction_api(
    auction_id: int,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    participant = join_auction(session, auction_id, current_user.id)
    if participant is None:
        raise HTTPException(
            status_code=400, detail="Создатель не может присоединиться как участник"
        )

    user_info = {
        "user_id": current_user.id,
        "username": current_user.username,
        "joined_at": (
            participant.joined_at.isoformat() if participant.joined_at else None
        ),
        "is_ready": participant.is_ready,
    }

    await manager.broadcast(
        json.dumps(
            {
                "type": "user_joined",
                "user": user_info,
                "message": f"Пользователь {current_user.username} присоединился к аукциону",
            }
        ),
        auction_id,
    )

    return RedirectResponse(url=f"/auctions/{auction_id}", status_code=303)


@app.post("/api/auctions/{auction_id}/toggle-ready")
async def toggle_ready_api(
    auction_id: int,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    participant, auction = toggle_ready_status(session, auction_id, current_user.id)

    if not participant:
        raise HTTPException(status_code=400, detail="Нельзя изменить готовность")

    message_data = {
        "type": "ready_update",
        "user_id": current_user.id,
        "username": current_user.username,
        "is_ready": participant.is_ready,
        "message": f"Пользователь {current_user.username} "
        + (
            "готов к началу аукциона"
            if participant.is_ready
            else "больше не готов к началу аукциона"
        ),
    }

    await manager.broadcast(json.dumps(message_data), auction_id)

    if auction:
        await manager.broadcast(
            json.dumps(
                {
                    "type": "auction_status_update",
                    "auction_status": auction.status,
                    "message": f"Статус аукциона: {auction.status}",
                }
            ),
            auction_id,
        )

    return {
        "status": "success",
        "is_ready": participant.is_ready,
        "auction_status": auction.status if auction else None,
    }


@app.post("/api/auctions/{auction_id}/start")
async def start_auction_api(
    auction_id: int,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    auction = start_auction(session, auction_id, current_user.id)
    if not auction:
        raise HTTPException(status_code=400, detail="Cannot start auction")

    db_participants = get_auction_participants_without_creator(
        session, auction_id, auction.creator_id
    )
    protocol_participants_ids = sorted([p["user_id"] for p in db_participants])

    await manager.broadcast(
        json.dumps(
            {
                "type": "auction_started",
                "message": "Auction started!",
                "auction_id": auction_id,
            }
        ),
        auction_id,
    )

    saved_k_values = auction_readiness_state.get(auction_id, {}).values()

    if saved_k_values:
        max_k = max(max(saved_k_values), 4)
    else:
        max_k = 10
        print(
            f"[Warning] No K values found for auction {auction_id}, using default {max_k}"
        )

    print(f"[Start API] Starting protocol for Auction {auction_id} with K={max_k}")

    init_msg = json.dumps(
        {"type": "INIT_PROTOCOL", "participants": protocol_participants_ids, "k": max_k}
    )

    await manager.broadcast(init_msg, auction_id, exclude_user_ids=[auction.creator_id])

    await manager.broadcast(
        json.dumps(
            {
                "type": "auction_status_update",
                "auction_status": auction.status,
                "message": "Auction is live!",
            }
        ),
        auction_id,
    )

    return RedirectResponse(url=f"/auctions/{auction_id}", status_code=303)


@app.post("/api/auctions/{auction_id}/finish")
async def finish_auction_api(
    auction_id: int,
    winner_id: int = Form(...),
    price: float = Form(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):

    auction = finish_auction(session, auction_id, price)

    if not auction:
        raise HTTPException(status_code=404, detail="Auction not found")

    winner_user = session.get(User, winner_id)
    winner_name = winner_user.username if winner_user else f"User {winner_id}"

    await manager.broadcast(
        json.dumps(
            {
                "type": "auction_finished",
                "winner_id": winner_id,
                "winner_name": winner_name,
                "price": price,
                "message": f"Аукцион завершен! Победитель: {winner_name}, Цена: {price}",
            }
        ),
        auction_id,
    )

    return {"status": "success"}


@app.websocket("/ws/auctions/{auction_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    auction_id: int,
    token: str = Query(...),
    session: Session = Depends(get_session),
):

    await websocket.accept()

    try:
        token = token.strip().strip("\"'").replace("Bearer ", "")
        try:
            current_user = get_current_user_from_token(token, session)
        except Exception:
            await websocket.close(code=1008, reason="Authentication failed")
            return

        auction = get_auction(session, auction_id)
        if not auction:
            await websocket.close(code=1008, reason="Auction not found")
            return

        is_creator = auction.creator_id == current_user.id

        user_info = None
        if not is_creator:
            participant = session.exec(
                select(AuctionParticipant).where(
                    AuctionParticipant.auction_id == auction_id,
                    AuctionParticipant.user_id == current_user.id,
                )
            ).first()

            if participant:
                user_info = {
                    "user_id": current_user.id,
                    "username": current_user.username,
                    "is_ready": participant.is_ready,
                    "joined_at": (
                        participant.joined_at.isoformat()
                        if participant.joined_at
                        else None
                    ),
                }

        await manager.connect(websocket, auction_id, current_user.id)

        if auction_id not in auction_readiness_state:
            auction_readiness_state[auction_id] = {}

        if auction.status == AuctionStatus.STARTED:
            db_participants = get_auction_participants_without_creator(
                session, auction_id, auction.creator_id
            )
            protocol_participants_ids = sorted([p["user_id"] for p in db_participants])

            if (not is_creator) and (current_user.id in protocol_participants_ids):
                await websocket.send_text(
                    json.dumps(
                        {
                            "type": "INIT_PROTOCOL",
                            "participants": protocol_participants_ids,
                            "my_user_id": current_user.id,
                        }
                    )
                )

        msg_payload = {
            "type": "user_connected",
            "user": user_info,
            "auction_status": auction.status,
            "message": f"Пользователь {current_user.username} подключился",
        }

        if is_creator:
            msg_payload["message"] = f"Connected to auction {auction_id}"
            await websocket.send_text(json.dumps(msg_payload))
        else:
            await manager.broadcast(json.dumps(msg_payload), auction_id)

            if auction_id in manager.user_connections:
                connected_users = []
                for uid in manager.user_connections[auction_id].keys():
                    if uid == current_user.id or uid == auction.creator_id:
                        continue

                    p_exists = session.exec(
                        select(AuctionParticipant).where(
                            AuctionParticipant.auction_id == auction_id,
                            AuctionParticipant.user_id == uid,
                        )
                    ).first()

                    if p_exists:
                        u_obj = session.get(User, uid)
                        if u_obj:
                            connected_users.append(
                                {
                                    "user_id": uid,
                                    "username": u_obj.username,
                                    "is_ready": p_exists.is_ready,
                                    "joined_at": (
                                        p_exists.joined_at.isoformat()
                                        if p_exists.joined_at
                                        else None
                                    ),
                                }
                            )

                if connected_users:
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "existing_users",
                                "users": connected_users,
                                "message": "Уже подключенные участники",
                            }
                        )
                    )

        while True:
            try:
                data = await websocket.receive_text()
                message = json.loads(data)

                if message.get("type") == "ping":
                    # await websocket.send_text(json.dumps({"type": "pong"}))
                    continue

                if message.get("type") == "CLIENT_READY":
                    req_k = message.get("bit_length", 4)

                    if auction_id not in auction_readiness_state:
                        auction_readiness_state[auction_id] = {}

                    auction_readiness_state[auction_id][current_user.id] = req_k

                    print(
                        f"[WS] User {current_user.id} is ready (k={req_k}). Waiting for creator to start."
                    )

                if message.get("type") == "PROTOCOL_ACTION":
                    await manager.handle_protocol_message(
                        message,
                        auction_id,
                        current_user.id,
                        creator_id=auction.creator_id,
                    )

            except WebSocketDisconnect:
                raise
            except Exception as e:
                print(f"[WS Error] User {current_user.id}: {e}")
                continue

    except WebSocketDisconnect:
        print(
            f"User {current_user.username if 'current_user' in locals() else 'Unknown'} disconnected"
        )

    finally:
        if "current_user" in locals():
            manager.disconnect(websocket, auction_id, current_user.id)

            if "is_creator" in locals() and not is_creator and "auction" in locals():
                await manager.broadcast(
                    json.dumps(
                        {
                            "type": "user_disconnected",
                            "user_id": current_user.id,
                            "username": current_user.username,
                            "message": f"Пользователь {current_user.username} отключился",
                        }
                    ),
                    auction_id,
                    exclude_user_ids=[current_user.id],
                )


@app.get("/logout")
async def logout():
    response = RedirectResponse(url="/", status_code=303)
    response.delete_cookie(key="access_token")
    return response
