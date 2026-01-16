const IS_PARTICIPANT = window.IS_PARTICIPANT || false;
const IS_CREATOR = window.IS_CREATOR || false;
const USER_ID = window.USER_ID || null;
const AUCTION_ID = window.AUCTION_ID || null;
const AUCTION_STATUS = window.AUCTION_STATUS || 'waiting_for_participants';

function getCookie(name) {
    const cookies = document.cookie.split(';');
    for (let i = 0; i < cookies.length; i++) {
        const cookie = cookies[i].trim();
        if (cookie.startsWith(name + '=')) {
            return decodeURIComponent(cookie.substring(name.length + 1));
        }
    }
    return null;
}

function getToken() {
    let token = getCookie('access_token');
    if (!token) {
        token = window.TOKEN || '';
    }
    if (token) {
        token = token.replace(/^["']|["']$/g, '');
        if (token.startsWith('Bearer ')) {
            token = token.substring(7);
        }
        token = token.trim();
    }
    return token;
}

function formatDateTime(dateString) {
    if (!dateString) return 'Только что';
    const date = new Date(dateString);
    return `${date.getDate().toString().padStart(2, '0')}.${(date.getMonth()+1).toString().padStart(2, '0')}.${date.getFullYear()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
}

window.sendClientReady = function(bitLength) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: "CLIENT_READY",
            bit_length: bitLength
        }));
    }
};

function removeNoParticipantsMessage() {
    const participantsList = document.getElementById('participants-list');
    if (!participantsList) return;
    
    const noParticipantsMessage = participantsList.querySelector('p.text-gray-500.text-center.py-8');
    if (noParticipantsMessage) {
        noParticipantsMessage.remove();
    }
}

function updateParticipantsCount() {
    const participantsList = document.getElementById('participants-list');
    if (!participantsList) return;
    
    const participantElements = participantsList.querySelectorAll('[id^="participant-"]');
    const count = participantElements.length;
    
    const header = participantsList.previousElementSibling;
    if (header && header.tagName === 'H3') {
        const baseText = header.querySelector('.base-text') || header;
        if (baseText.classList && baseText.classList.contains('base-text')) {
            baseText.textContent = `Участники (${count})`;
        } else {
            header.innerHTML = `<span class="base-text">Участники (${count})</span>
                                <span class="ml-2 text-sm text-gray-500 font-normal">(кроме создателя)</span>`;
        }
    }
}

function createParticipantElement(user) {
    const participantDiv = document.createElement('div');
    participantDiv.id = `participant-${user.user_id || user.id}`;
    participantDiv.className = `flex items-center justify-between p-3 border rounded-lg slide-in ${user.is_ready ? 'bg-green-50 border-green-200' : ''}`;
    
    participantDiv.innerHTML = `
        <div class="flex items-center">
            <div class="w-10 h-10 bg-indigo-100 rounded-full flex items-center justify-center mr-3">
                <i class="fas fa-user text-indigo-600"></i>
            </div>
            <div>
                <p class="font-medium">${user.username}</p>
                <p class="text-sm text-gray-500">
                    ${user.joined_at ? 'Присоединился ' + formatDateTime(user.joined_at) : 'Подключен'}
                </p>
            </div>
        </div>
        <div>
            ${user.is_ready ? 
                '<span class="px-2 py-1 bg-green-100 text-green-800 text-sm rounded-full"><i class="fas fa-check mr-1"></i>Готов</span>' :
                '<span class="px-2 py-1 bg-yellow-100 text-yellow-800 text-sm rounded-full"><i class="fas fa-clock mr-1"></i>Ожидает</span>'
            }
        </div>
    `;
    return participantDiv;
}

function addParticipantToUI(user) {
    if (document.getElementById(`participant-${user.user_id || user.id}`)) {
        return;
    }
    
    const participantsList = document.getElementById('participants-list');
    if (!participantsList) return;
    
    removeNoParticipantsMessage();
    
    const participantDiv = createParticipantElement(user);
    participantsList.appendChild(participantDiv);
    updateParticipantsCount();
}

function addParticipantsBatch(users) {
    const participantsList = document.getElementById('participants-list');
    if (!participantsList) return;

    removeNoParticipantsMessage();

    const fragment = document.createDocumentFragment();
    let addedCount = 0;

    users.forEach(user => {
        if (!document.getElementById(`participant-${user.user_id || user.id}`)) {
            fragment.appendChild(createParticipantElement(user));
            addedCount++;
        }
    });

    if (addedCount > 0) {
        participantsList.appendChild(fragment);
        updateParticipantsCount();
    }
}

function updateParticipantStatus(userId, isReady) {
    const participantDiv = document.getElementById(`participant-${userId}`);
    if (participantDiv) {
        participantDiv.classList.add('status-update');
        setTimeout(() => {
            participantDiv.classList.remove('status-update');
        }, 1000);
        
        if (isReady) {
            participantDiv.classList.add('bg-green-50', 'border-green-200');
            participantDiv.classList.remove('bg-yellow-50', 'border-yellow-200');
            
            const statusSpan = participantDiv.querySelector('span');
            if (statusSpan) {
                statusSpan.className = 'px-2 py-1 bg-green-100 text-green-800 text-sm rounded-full';
                statusSpan.innerHTML = '<i class="fas fa-check mr-1"></i>Готов';
            }
        } else {
            participantDiv.classList.add('bg-yellow-50', 'border-yellow-200');
            participantDiv.classList.remove('bg-green-50', 'border-green-200');
            
            const statusSpan = participantDiv.querySelector('span');
            if (statusSpan) {
                statusSpan.className = 'px-2 py-1 bg-yellow-100 text-yellow-800 text-sm rounded-full';
                statusSpan.innerHTML = '<i class="fas fa-clock mr-1"></i>Ожидает';
            }
        }
        
        if (userId === USER_ID && IS_PARTICIPANT) {
            updateReadyButton(isReady);
        }
    }
}

function updateReadyButton(isReady) {
    const readyButton = document.getElementById('ready-button');
    const readyButtonText = document.getElementById('ready-button-text');
    const readyStatus = document.getElementById('ready-status');
    const bidInput = document.getElementById('secret-bid-input');
    
    if (!readyButton || !readyStatus) return;
    
    if (isReady) {
        readyButton.className = "w-full py-3 px-4 rounded-lg transition duration-200 ease-in-out transform hover:scale-[1.01] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 shadow-md flex items-center justify-center font-bold text-lg bg-green-600 hover:bg-green-700 text-white";
        readyButton.innerHTML = '<i class="fas fa-check mr-2"></i><span id="ready-button-text">Готов (Изменить)</span>';
        
        readyStatus.className = "mt-3 text-sm text-center font-medium transition-colors duration-300 text-green-600";
        readyStatus.innerHTML = '<i class="fas fa-check-circle mr-1"></i>Ставка принята. Ожидание начала.';
        
        if (bidInput) bidInput.disabled = true;
        
    } else {
        readyButton.className = "w-full py-3 px-4 rounded-lg transition duration-200 ease-in-out transform hover:scale-[1.01] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 shadow-md flex items-center justify-center font-bold text-lg bg-indigo-600 hover:bg-indigo-700 text-white";
        readyButton.innerHTML = '<i class="fas fa-gavel mr-2"></i><span id="ready-button-text">Подтвердить ставку</span>';
        
        readyStatus.className = "mt-3 text-sm text-center font-medium transition-colors duration-300 text-indigo-600";
        readyStatus.innerHTML = '<i class="fas fa-info-circle mr-1"></i>Нажмите кнопку для подтверждения';
        
        if (bidInput) bidInput.disabled = false;
    }
}

function updateCreatorInterface(status, readyCount = null, totalCount = null) {
    const creatorControls = document.getElementById('creator-controls');
    if (!creatorControls || !IS_CREATOR) return;
    
    let newHtml = '';
    
    switch(status) {
        case 'ready_to_start':
            newHtml = `
                <div id="start-auction-container">
                    <form method="post" action="/api/auctions/${AUCTION_ID}/start" id="start-auction-form">
                        <button type="button" id="start-auction-button" 
                                class="w-full bg-green-600 text-white py-3 rounded-lg hover:bg-green-700 transition duration-200 flex items-center justify-center">
                            <i class="fas fa-play mr-2"></i>
                            <span>Начать аукцион</span>
                        </button>
                    </form>
                    <div id="start-auction-loading" class="hidden mt-2 text-center">
                        <div class="inline-flex items-center px-4 py-2 bg-green-100 text-green-800 rounded-lg">
                            <i class="fas fa-spinner fa-spin mr-2"></i>
                            <span>Запуск аукциона...</span>
                        </div>
                    </div>
                </div>
            `;
            break;
            
        case 'waiting_for_participants':
            const ready = readyCount || 0;
            const total = totalCount || 0;
            let message = 'Ожидание участников...';
            if (total > 0) {
                message = `Ожидание готовности ${total} участника(ов)...`;
                if (ready > 0) {
                    message += ` <span id="ready-count" class="font-bold">(${ready} готово)</span>`;
                }
            }
            
            newHtml = `
                <div id="waiting-message" class="bg-blue-50 p-3 rounded">
                    <p class="text-blue-800">
                        <i class="fas fa-clock mr-2"></i>
                        ${message}
                    </p>
                </div>
            `;
            break;
            
        case 'started':
            newHtml = `
                <div class="bg-green-50 p-3 rounded">
                    <p class="text-green-800">
                        <i class="fas fa-check-circle mr-2"></i>Аукцион начат!
                    </p>
                </div>
            `;
            break;
            
        default:
            return;
    }
    
    creatorControls.innerHTML = newHtml;
    
    if (status === 'ready_to_start') {
        setupStartButtonListener();
    }
}

function updateAuctionStatusElement(status) {
    const statusElement = document.querySelector('.auction-status');
    if (!statusElement) return;
    
    let statusText = '';
    let statusClasses = '';
    
    switch(status) {
        case 'waiting_for_participants':
            statusText = 'Ожидание участников';
            statusClasses = 'bg-yellow-100 text-yellow-800';
            break;
        case 'ready_to_start':
            statusText = 'Готов к старту';
            statusClasses = 'bg-green-100 text-green-800';
            break;
        case 'started':
            statusText = 'Аукцион начат';
            statusClasses = 'bg-blue-100 text-blue-800';
            break;
        default:
            statusText = 'Завершен';
            statusClasses = 'bg-red-100 text-red-800';
    }
    
    statusElement.textContent = statusText;
    statusElement.className = `px-3 py-1 rounded-full auction-status ${statusClasses}`;
}

function updateInterfaceByAuctionStatus(status) {
    const readyButtonContainer = document.getElementById('ready-button-container');
    const joinButtonForm = document.getElementById('join-auction-form');
    
    if (status === 'waiting_for_participants') {
        if (joinButtonForm && !IS_PARTICIPANT && !IS_CREATOR) {
            joinButtonForm.style.display = 'block';
        }
    } else if (status === 'ready_to_start') {
        if (readyButtonContainer) {
            readyButtonContainer.style.display = 'none';
        }
        if (joinButtonForm) {
            joinButtonForm.style.display = 'none';
        }
    } else if (status === 'started') {
        if (readyButtonContainer) {
            readyButtonContainer.style.display = 'none';
        }
        if (joinButtonForm) {
            joinButtonForm.style.display = 'none';
        }
    }
}

function updateReadyCount() {
    const readyCountElement = document.getElementById('ready-count');
    if (!readyCountElement) return;
    
    const participantElements = document.querySelectorAll('[id^="participant-"]');
    let readyCount = 0;
    
    participantElements.forEach(div => {
        if (div.classList.contains('bg-green-50')) {
            readyCount++;
        }
    });
    
    readyCountElement.textContent = `(${readyCount} готово)`;
}

function showNotification(message, type = 'info') {
    const existingNotifications = document.querySelectorAll('[data-notification]');
    for (const notif of existingNotifications) {
        if (notif.textContent.includes(message)) {
            return;
        }
    }
    
    const notification = document.createElement('div');
    notification.setAttribute('data-notification', 'true');
    notification.className = `fixed top-4 right-4 px-4 py-3 rounded-lg shadow-lg z-50 animate-fade-in ${
        type === 'error' ? 'bg-red-100 text-red-800 border border-red-200' :
        type === 'warning' ? 'bg-yellow-100 text-yellow-800 border border-yellow-200' :
        type === 'success' ? 'bg-green-100 text-green-800 border border-green-200' :
        'bg-blue-100 text-blue-800 border border-blue-200'
    }`;
    notification.innerHTML = `
        <div class="flex items-center">
            <i class="fas ${
                type === 'error' ? 'fa-exclamation-circle' :
                type === 'warning' ? 'fa-exclamation-triangle' :
                type === 'success' ? 'fa-check-circle' :
                'fa-info-circle'
            } mr-2"></i>
            <span>${message}</span>
        </div>
    `;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
        notification.style.opacity = '0';
        notification.style.transition = 'opacity 0.5s';
        setTimeout(() => {
            notification.remove();
        }, 500);
    }, 5000);
}

function initExistingParticipants() {
    const hasParticipants = document.querySelectorAll('[id^="participant-"]').length > 0;
    
    if (!hasParticipants) {
        const noParticipantsMessage = document.getElementById('no-participants-message');
        if (noParticipantsMessage) {
            console.log('Сообщение "Пока нет участников" отображается');
        }
    } else {
        updateParticipantsCount();
    }
}

function initReadyButton() {
    if (!IS_PARTICIPANT) return;
    
    const userParticipantDiv = document.getElementById(`participant-${USER_ID}`);
    if (userParticipantDiv) {
        const isReady = userParticipantDiv.classList.contains('bg-green-50');
        updateReadyButton(isReady);
    }
}

function initInterface() {
    updateInterfaceByAuctionStatus(AUCTION_STATUS);
    updateAuctionStatusElement(AUCTION_STATUS);
    
    if (IS_CREATOR) {
        const participantElements = document.querySelectorAll('[id^="participant-"]');
        const totalCount = participantElements.length;
        let readyCount = 0;
        
        participantElements.forEach(div => {
            if (div.classList.contains('bg-green-50')) {
                readyCount++;
            }
        });
        
        updateCreatorInterface(AUCTION_STATUS, readyCount, totalCount);
    }
    
    if (IS_PARTICIPANT) {
        initReadyButton();
    }
}

let ws = null;

function setupWebSocket() {
    const token = getToken();
    if (!token) {
        console.error('No token found for WebSocket');
        return null;
    }
    
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
    }
    
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/auctions/${AUCTION_ID}?token=${encodeURIComponent(token)}`;
    
    return new WebSocket(wsUrl);
}

function initWebSocket() {
    ws = setupWebSocket();
    
    if (!ws) {
        console.error('Failed to create WebSocket connection');
        return;
    }
    
    ws.onopen = function() {
        console.log('WebSocket connected to auction', AUCTION_ID);
        
        setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ping' }));
            }
        }, 30000);
    };
    
    ws.onmessage = function(event) {
        try {
            const data = JSON.parse(event.data);
            console.log('WebSocket message:', data);
            
            switch(data.type) {
                case 'INIT_PROTOCOL':
                    if (IS_CREATOR) {
                        console.log("Создатель наблюдает за протоколом...");
                        return; 
                    }

                    if (!window.auctionProtocol) {
                        const myBid = window.MY_BID_VALUE || 0;

                        const onWinnerFound = (result) => {
                            console.log("Победитель найден:", result);
                            
                            if (result.isMe) {
                                console.log("Я победитель, отправляю отчет на сервер...");
                                const formData = new FormData();
                                formData.append('winner_id', result.winnerId);
                                formData.append('price', result.price);
                                
                                fetch(`/api/auctions/${window.AUCTION_ID}/finish`, {
                                    method: 'POST',
                                    headers: { 'Authorization': `Bearer ${window.TOKEN}` },
                                    body: formData
                                }).catch(err => console.error("Ошибка при финализации:", err));
                            }
                        };

                        window.auctionProtocol = new AuctionProtocol(
                            ws, window.USER_ID, data.participants, data.k, myBid, onWinnerFound
                        );
                        
                        window.auctionProtocol.startAutoProtocol();
                    }
                    break;

                case 'PROTOCOL_MSG':
                    if(window.auctionProtocol) {
                        window.auctionProtocol.onMessage(data);
                    }
                    break;

                case 'connected':
                    console.log(`Connected as ${data.user ? data.user.username : 'creator'}`);
                    if (data.auction_status) {
                        updateInterfaceByAuctionStatus(data.auction_status);
                        updateAuctionStatusElement(data.auction_status);
                        
                        if (IS_CREATOR) {
                            const participantElements = document.querySelectorAll('[id^="participant-"]');
                            const totalCount = participantElements.length;
                            let readyCount = 0;
                            
                            participantElements.forEach(div => {
                                if (div.classList.contains('bg-green-50')) {
                                    readyCount++;
                                }
                            });
                            
                            updateCreatorInterface(data.auction_status, readyCount, totalCount);
                        }
                    }
                    break;
                    
                case 'existing_users':
                    if (data.users && Array.isArray(data.users)) {
                        addParticipantsBatch(data.users);
                    }
                    break;
                    
                case 'user_connected':
                    console.log(`User ${data.user.username} connected`);
                    if (!IS_CREATOR || data.user.user_id !== USER_ID) {
                        showNotification(`Пользователь ${data.user.username} подключился`, 'info');
                    }
                    break;
                    
                case 'user_joined':
                    console.log(`User ${data.user.username} joined the auction`);
                    addParticipantToUI(data.user);
                    
                    if (data.user.user_id === USER_ID) {
                        showNotification("Вы успешно присоединились к аукциону", 'success');
                    } else {
                        showNotification(data.message, 'info');
                    }
                    
                    if (IS_CREATOR) {
                        const participantElements = document.querySelectorAll('[id^="participant-"]');
                        updateCreatorInterface('waiting_for_participants', 0, participantElements.length);
                    }
                    break;
                    
                case 'ready_update':
                    console.log(`User ${data.username} ready status: ${data.is_ready}`);
                    
                    updateParticipantStatus(data.user_id, data.is_ready);
                    
                    if (data.user_id === USER_ID && IS_PARTICIPANT) {
                        updateReadyButton(data.is_ready);
                    }
                    
                    if (IS_CREATOR) {
                        updateReadyCount();
                    }
                    break;
                    
                case 'auction_status_update':
                    console.log('Auction status update:', data.auction_status);
                    
                    updateInterfaceByAuctionStatus(data.auction_status);
                    updateAuctionStatusElement(data.auction_status);
                    
                    if (IS_CREATOR) {
                        const participantElements = document.querySelectorAll('[id^="participant-"]');
                        const totalCount = participantElements.length;
                        let readyCount = 0;
                        
                        participantElements.forEach(div => {
                            if (div.classList.contains('bg-green-50')) {
                                readyCount++;
                            }
                        });
                        
                        updateCreatorInterface(data.auction_status, readyCount, totalCount);
                    }
                    
                    if (data.message) {
                        showNotification(data.message, 'info');
                    }
                    break;
                    
                case 'auction_started':
                    console.log('Auction started');
                    
                    updateInterfaceByAuctionStatus('started');
                    updateAuctionStatusElement('started');
                    
                    if (IS_CREATOR) {
                        updateCreatorInterface('started');
                    }
                    
                    showNotification(data.message, 'success');
                    
                    break;

                case 'auction_finished':
                    console.log("Аукцион завершен!", data);
                    
                    updateAuctionStatusElement('finished');
                    const statusBadge = document.querySelector('.auction-status');
                    if(statusBadge) {
                        statusBadge.textContent = "Завершен";
                        statusBadge.className = "px-3 py-1 rounded-full auction-status bg-red-100 text-red-800";
                    }

                    const winnerName = data.winner_name;
                    const finalPrice = data.price;
                    const amIWinner = (data.winner_id == window.USER_ID);

                    let msgHtml = '';
                    if (IS_CREATOR) {
                        msgHtml = `
                            <div class="bg-purple-100 border-l-4 border-purple-500 text-purple-700 p-4 mb-4 rounded shadow-md">
                                <p class="font-bold text-lg"><i class="fas fa-flag-checkered mr-2"></i>Аукцион завершен!</p>
                                <p>Победитель: <strong>${winnerName}</strong></p>
                                <p>Финальная цена: <strong>${finalPrice} ₽</strong></p>
                            </div>
                        `;
                        const creatorControls = document.getElementById('creator-controls');
                        if(creatorControls) creatorControls.innerHTML = msgHtml;

                    } else if (amIWinner) {
                        msgHtml = `
                            <div class="bg-green-100 border-l-4 border-green-500 text-green-700 p-6 mb-4 rounded shadow-lg animate-pulse">
                                <h2 class="font-bold text-2xl mb-2"><i class="fas fa-trophy mr-2"></i>ПОЗДРАВЛЯЕМ!</h2>
                                <p class="text-xl">Вы выиграли этот аукцион!</p>
                                <p class="text-lg mt-2">Цена к оплате: <strong>${finalPrice} ₽</strong></p>
                            </div>
                        `;
                    } else {
                        msgHtml = `
                            <div class="bg-gray-100 border-l-4 border-gray-500 text-gray-700 p-4 mb-4 rounded shadow-md">
                                <p class="font-bold text-lg">Аукцион завершен</p>
                                <p>Победитель: ${winnerName}</p>
                                <p>Цена: ${finalPrice} ₽</p>
                            </div>
                        `;
                    }

                    const container = document.querySelector('.grid.md\\:grid-cols-2') || document.querySelector('.container');
                    if (container) {
                        const notificationDiv = document.createElement('div');
                        notificationDiv.className = "col-span-2 mb-6";
                        notificationDiv.innerHTML = msgHtml;
                        container.insertBefore(notificationDiv, container.firstChild);
                    }
                    
                    const protocolPanel = document.getElementById('protocol-container');
                    if(protocolPanel) protocolPanel.style.display = 'none';

                    break;
                    
                case 'user_disconnected':
                    console.log(`User ${data.username} disconnected`);
                    showNotification(data.message, 'warning');
                    break;
            }
        } catch (error) {
            console.error('Error processing WebSocket message:', error);
        }
    };
    
    ws.onerror = function(error) {
        console.error('WebSocket error:', error);
        showNotification('Ошибка соединения с сервером', 'error');
    };
    
    ws.onclose = function(event) {
        console.log(`WebSocket disconnected. Code: ${event.code}, Reason: ${event.reason}`);
        
        if (event.code !== 1000 && event.code !== 1005) {
            showNotification('Соединение потеряно. Переподключение через 3 секунды...', 'warning');
            setTimeout(initWebSocket, 3000);
        }
    };
}

function setupReadyButtonListener() {
    const readyButton = document.getElementById('ready-button');
    const bidInput = document.getElementById('secret-bid-input');
    
    if (!readyButton || !bidInput) return;
    
    const newButton = readyButton.cloneNode(true);
    readyButton.parentNode.replaceChild(newButton, readyButton);
    
    newButton.addEventListener('click', async function(e) {
        e.preventDefault();
        
        newButton.classList.add('scale-95');
        setTimeout(() => newButton.classList.remove('scale-95'), 150);
        
        const isCurrentlyReady = newButton.classList.contains('bg-green-600');
        
        if (!isCurrentlyReady) {
            const val = parseInt(bidInput.value);
            if (isNaN(val) || val <= 0) {
                showNotification("Пожалуйста, введите корректную ставку!", "warning");
                bidInput.focus();
                return;
            }
            
            window.MY_BID_VALUE = val;
            
            bidInput.disabled = true;
            
            const neededBits = val.toString(2).length;
            if (window.sendClientReady) {
                window.sendClientReady(neededBits);
            }
            
            console.log(`Ставка ${val} принята (bits=${neededBits}). Отправка на сервер...`);
        } 
        else {
            bidInput.disabled = false;
        }

        try {
            const response = await fetch(`/api/auctions/${window.AUCTION_ID}/toggle-ready`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${window.TOKEN}`
                }
            });
            
            if (!response.ok) {
                throw new Error("Ошибка API");
            }
            
        } catch (error) {
            console.error('Error:', error);
            showNotification('Ошибка связи с сервером', 'error');
            bidInput.disabled = isCurrentlyReady;
        }
    });
}

function setupStartButtonListener() {
    const startForm = document.getElementById('start-auction-form');
    if (!startForm) return;
    
    const startButton = document.getElementById('start-auction-button');
    const startLoading = document.getElementById('start-auction-loading');
    
    startForm.addEventListener('submit', function(e) {
        e.preventDefault();
        
        if (startButton) {
            startButton.style.display = 'none';
        }
        if (startLoading) {
            startLoading.classList.remove('hidden');
        }
        
        fetch(startForm.action, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(new FormData(startForm))
        })
        .then(response => {
            if (response.ok || response.redirected) {
                if (startLoading) {
                    startLoading.innerHTML = `
                        <div class="inline-flex items-center px-4 py-2 bg-green-100 text-green-800 rounded-lg">
                            <i class="fas fa-check mr-2"></i>
                            <span>Аукцион запускается...</span>
                        </div>
                    `;
                }
            } else {
                return response.json().then(err => { throw err; });
            }
        })
        .catch(error => {
            console.error('Error starting auction:', error);
            
            if (startButton) {
                startButton.style.display = 'block';
            }
            if (startLoading) {
                startLoading.classList.add('hidden');
            }
            
            const errorMessage = error.detail || error.message || 'Ошибка при запуске аукциона';
            showNotification(errorMessage, 'error');
        });
    });
    
    if (startButton) {
        startButton.addEventListener('click', function() {
            startForm.dispatchEvent(new Event('submit'));
        });
    }
}

function setupJoinButtonListener() {
    const joinForm = document.getElementById('join-auction-form');
    if (!joinForm) return;
    
    const joinButton = document.getElementById('join-auction-button');
    const joinLoading = document.getElementById('join-loading');
    
    joinForm.addEventListener('submit', function(e) {
        e.preventDefault();
        
        if (joinButton) {
            joinButton.style.display = 'none';
        }
        if (joinLoading) {
            joinLoading.classList.remove('hidden');
        }
        
        fetch(joinForm.action, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(new FormData(joinForm))
        })
        .then(response => {
            if (response.ok || response.redirected) {
                if (response.redirected) {
                    window.location.href = response.url;
                } else {
                    window.location.reload();
                }
            } else {
                return response.json().then(err => { throw err; });
            }
        })
        .catch(error => {
            console.error('Error joining auction:', error);
            
            if (joinButton) {
                joinButton.style.display = 'block';
            }
            if (joinLoading) {
                joinLoading.classList.add('hidden');
            }
            
            const errorMessage = error.detail || error.message || 'Ошибка при присоединении к аукциону';
            showNotification(errorMessage, 'error');
        });
    });
}

function addAnimationsStyles() {
    if (document.getElementById('animations-styles')) return;
    
    const style = document.createElement('style');
    style.id = 'animations-styles';
    style.textContent = `
        @keyframes fade-in {
            from { opacity: 0; transform: translateY(-10px); }
            to { opacity: 1; transform: translateY(0); }
        }
        @keyframes pulse-ring {
            0% {
                transform: scale(0.95);
                box-shadow: 0 0 0 0 rgba(59, 130, 246, 0.7);
            }
            70% {
                transform: scale(1);
                box-shadow: 0 0 0 10px rgba(59, 130, 246, 0);
            }
            100% {
                transform: scale(0.95);
                box-shadow: 0 0 0 0 rgba(59, 130, 246, 0);
            }
        }
        @keyframes slide-in {
            from { opacity: 0; transform: translateX(-20px); }
            to { opacity: 1; transform: translateX(0); }
        }
        @keyframes status-update {
            0% { background-color: transparent; }
            50% { background-color: rgba(59, 130, 246, 0.1); }
            100% { background-color: transparent; }
        }
        .animate-fade-in {
            animation: fade-in 0.3s ease-out;
        }
        .pulse-ring {
            animation: pulse-ring 2s infinite;
        }
        .slide-in {
            animation: slide-in 0.3s ease-out;
        }
        .status-update {
            animation: status-update 1s ease;
        }
        .scale-95 {
            transform: scale(0.95);
            transition: transform 150ms ease-in-out;
        }
        .hidden {
            display: none !important;
        }
    `;
    document.head.appendChild(style);
}

window.addEventListener('error', function(e) {
    console.error('Global error:', e.message, 'at', e.filename, ':', e.lineno);
});

window.addEventListener('unhandledrejection', function(e) {
    console.error('Unhandled promise rejection:', e.reason);
});

document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM loaded, initializing...');
    
    initInterface();
    
    initExistingParticipants();
    
    setupReadyButtonListener();
    setupStartButtonListener();
    setupJoinButtonListener();
    
    initWebSocket();
    
    addAnimationsStyles();
    
    console.log('Initialization complete');
});