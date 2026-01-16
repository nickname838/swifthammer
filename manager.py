from fastapi import WebSocket
from typing import Optional
from pprint import pprint
import json


class ConnectionManager:
    def __init__(self):
        self.active_connections: dict[int, list[WebSocket]] = {}
        self.user_connections: dict[int, dict[int, WebSocket]] = (
            {}
        )

    async def connect(self, websocket: WebSocket, auction_id: int, user_id: int):
        if auction_id not in self.active_connections:
            self.active_connections[auction_id] = []
            self.user_connections[auction_id] = {}

        self.active_connections[auction_id].append(websocket)
        self.user_connections[auction_id][user_id] = websocket

    def disconnect(self, websocket: WebSocket, auction_id: int, user_id: int):
        if auction_id in self.active_connections:
            self.active_connections[auction_id] = [
                conn
                for conn in self.active_connections[auction_id]
                if conn != websocket
            ]

        if (
            auction_id in self.user_connections
            and user_id in self.user_connections[auction_id]
        ):
            del self.user_connections[auction_id][user_id]

        if (
            auction_id in self.active_connections
            and not self.active_connections[auction_id]
        ):
            del self.active_connections[auction_id]
        if (
            auction_id in self.user_connections
            and not self.user_connections[auction_id]
        ):
            del self.user_connections[auction_id]

    async def send_to_user(self, message: str, auction_id: int, user_id: int):
        if (
            auction_id in self.user_connections
            and user_id in self.user_connections[auction_id]
        ):
            try:
                await self.user_connections[auction_id][user_id].send_text(message)
            except Exception as e:
                print(f"Error sending to user {user_id}: {e}")

    async def broadcast(
        self, message: str, auction_id: int, exclude_user_ids: list[int] = None
    ):
        if auction_id not in self.active_connections:
            return

        excluded_sockets = set()
        if exclude_user_ids and auction_id in self.user_connections:
            for uid in exclude_user_ids:
                if uid in self.user_connections[auction_id]:
                    excluded_sockets.add(self.user_connections[auction_id][uid])

        disconnected = []
        for connection in self.active_connections[auction_id]:
            try:
                if connection not in excluded_sockets:
                    await connection.send_text(message)
            except Exception as e:
                print(f"Error broadcasting to WebSocket: {e}")
                disconnected.append(connection)

        for conn in disconnected:
            self.cleanup_disconnected(conn, auction_id)

    def cleanup_disconnected(self, websocket: WebSocket, auction_id: int):
        if auction_id in self.active_connections:
            self.active_connections[auction_id] = [
                conn
                for conn in self.active_connections[auction_id]
                if conn != websocket
            ]

        if auction_id in self.user_connections:
            user_id_to_remove = None
            for uid, conn in self.user_connections[auction_id].items():
                if conn == websocket:
                    user_id_to_remove = uid
                    break

            if user_id_to_remove:
                del self.user_connections[auction_id][user_id_to_remove]

        self.cleanup_empty(auction_id)

    def cleanup_empty(self, auction_id: int):
        if (
            auction_id in self.active_connections
            and not self.active_connections[auction_id]
        ):
            del self.active_connections[auction_id]

        if (
            auction_id in self.user_connections
            and not self.user_connections[auction_id]
        ):
            del self.user_connections[auction_id]

    def get_ordered_participants(
        self, auction_id: int, exclude_user_id: int = None
    ) -> list[int]:
        if auction_id not in self.user_connections:
            return []

        connected_ids = sorted(self.user_connections[auction_id].keys())

        if exclude_user_id is not None:
            connected_ids = [uid for uid in connected_ids if uid != exclude_user_id]

        return connected_ids

    def get_neighbors(self, auction_id: int, user_id: int, exclude_user_id: int = None):
        participants = self.get_ordered_participants(auction_id, exclude_user_id)

        if not participants or user_id not in participants:
            return None, None

        idx = participants.index(user_id)
        n = len(participants)

        next_id = participants[(idx + 1) % n]
        prev_id = participants[(idx - 1 + n) % n]

        return next_id, prev_id

    async def handle_protocol_message(
        self, data: dict, auction_id: int, sender_id: int, creator_id: int
    ):
        msg_type = data.get("sub_type")
        payload = data.get("payload")

        next_id, prev_id = self.get_neighbors(
            auction_id, sender_id, exclude_user_id=creator_id
        )

        if sender_id == creator_id:
            return

        if msg_type == "RING_FORWARD":
            if next_id:
                await self.send_to_user(
                    json.dumps(
                        {
                            "type": "PROTOCOL_MSG",
                            "sub_type": "RING_FORWARD",
                            "sender_id": sender_id,
                            "payload": payload,
                        }
                    ),
                    auction_id,
                    next_id,
                )

        elif msg_type == "RING_BACKWARD":
            if prev_id:
                await self.send_to_user(
                    json.dumps(
                        {
                            "type": "PROTOCOL_MSG",
                            "sub_type": "RING_BACKWARD",
                            "sender_id": sender_id,
                            "payload": payload,
                        }
                    ),
                    auction_id,
                    prev_id,
                )

        elif msg_type == "DIRECT":
            target_id = data.get("target_id")
            if target_id and target_id != creator_id:
                await self.send_to_user(
                    json.dumps(
                        {
                            "type": "PROTOCOL_MSG",
                            "sub_type": "DIRECT",
                            "sender_id": sender_id,
                            "payload": payload,
                        }
                    ),
                    auction_id,
                    target_id,
                )

        elif msg_type == "BROADCAST":
            await self.broadcast(
                json.dumps(
                    {
                        "type": "PROTOCOL_MSG",
                        "sub_type": "BROADCAST",
                        "sender_id": sender_id,
                        "payload": payload,
                    }
                ),
                auction_id,
            )
