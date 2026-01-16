const MathUtils = {
    randRange: (min, max) => {
        const range = max - min;
        const bits = range.toString(2).length;
        let rand;
        do {
            let hex = "";
            for (let i = 0; i < Math.ceil(bits / 4); i++) {
                hex += Math.floor(Math.random() * 16).toString(16);
            }
            rand = BigInt("0x" + hex);
        } while (rand >= range);
        return min + rand;
    },
    mod: (a, n) => ((a % n) + n) % n,
    modPow: (base, exp, mod) => {
        let res = 1n;
        base %= mod;
        while (exp > 0n) {
            if (exp % 2n === 1n) res = (res * base) % mod;
            base = (base * base) % mod;
            exp /= 2n;
        }
        return res;
    },
    modMult: (a, b, mod) => (a * b) % mod,
    modInverse: (a, m) => {
        let m0 = m, y = 0n, x = 1n;
        if (m === 1n) return 0n;
        while (a > 1n) {
            let q = a / m;
            let t = m;
            m = a % m;
            a = t;
            t = y;
            y = x - q * y;
            x = t;
        }
        if (x < 0n) x += m0;
        return x;
    }
};

class AuctionProtocol {
    constructor(ws, myUserId, participantsList, k_param, initialBid, onWinnerCallback) {
        this.ws = ws;
        this.myUserId = myUserId;
        this.participants = participantsList; 
        this.n = participantsList.length;
        this.myIdx = this.participants.indexOf(myUserId);
        this.onWinnerCallback = onWinnerCallback;
        this.initialBid = BigInt(initialBid);
        this.p = 2063n; 
        this.g = 5n;    
        this.k = parseInt(k_param);
        this.order = this.p - 1n;

        this.state = {
            secrets: { a: [], c: [], e: [] },
            commitments: {},
            sharing: { receivedA: {}, Y: [], receivedB: {}, generatedB: {} },
            keyShares: { 
                K: Array(this.n).fill(null),
                F: Array(this.n).fill(null),
                C: Array(this.n).fill(null)
            },
            finalKeys: { K: [], F: [], C: [] },
            
            price: {
                currentBit: 0,
                results: [],
                isFinished: false,
                storage: {} 
            },
            
            verification: {
                collectedProofs: {}, 
                isVerified: false
            },

            myBid: null,
            winnerFound: false,
            winnerAnnounced: false,

            sharingStarted: false,
            priceDetermStarted: false
        };
        
        for(let j=0; j<this.k; j++) {
            this.state.price.storage[j] = {
                finalB: null, finalP: null, tempB: {}, tempP: {},
                receivedD: {}, tempFinalD: {},
                bp_calculated: false, d_calc_started: false, final_d_processed: false
            };
        }
        
        this.initSecrets();
        this.log(`Протокол инициализирован. Участников: ${this.n}, K=${this.k}, Ставка=${this.initialBid}`);
    }

    log(msg) {
        console.log(`[Protocol] ${msg}`);
        const logDiv = document.getElementById('protocol-logs');
        if (logDiv) {
            const entry = document.createElement('div');
            entry.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
            logDiv.appendChild(entry);
            logDiv.scrollTop = logDiv.scrollHeight;
        }
    }

    _send(type, payload, targetId = null) {
        const serialize = (obj) => JSON.parse(JSON.stringify(obj, (key, value) =>
            typeof value === 'bigint' ? value.toString() : value
        ));
        const msg = { type: "PROTOCOL_ACTION", sub_type: type, payload: serialize(payload) };
        if (targetId !== null) msg.target_id = targetId;
        this.ws.send(JSON.stringify(msg));
    }
    
    sendForward(payload) { this._send("RING_FORWARD", payload); }
    sendBackward(payload) { this._send("RING_BACKWARD", payload); }
    sendDirect(targetId, payload) { this._send("DIRECT", payload, targetId); }
    sendBroadcast(payload) { this._send("BROADCAST", payload); }

    initSecrets() {
        this.state.secrets.a = [];
        this.state.secrets.c = [];
        this.state.secrets.e = [];

        for (let r = 0; r < this.n; r++) {
            const row = [];
            for (let c = 0; c < this.k; c++) { row.push(MathUtils.randRange(1n, this.order)); }
            this.state.secrets.a.push(row);
        }
        for (let i = 0; i < this.n; i++) { this.state.secrets.c.push(MathUtils.randRange(1n, this.order)); }
        for (let j = 0; j < this.k; j++) { this.state.secrets.e.push(MathUtils.randRange(1n, this.order)); }

        const serializeBigInt = (obj) => JSON.parse(JSON.stringify(obj, (key, value) =>
            typeof value === 'bigint' ? value.toString() : value
        ));

        console.group("Local Secrets Generated");
        console.log("Matrix 'a' (для KeyGen/Sharing):", serializeBigInt(this.state.secrets.a));
        console.log("Array 'c' (для Commitment):", serializeBigInt(this.state.secrets.c));
        console.log("Array 'e' (для возведения в степень):", serializeBigInt(this.state.secrets.e));
        console.groupEnd();

        console.log("Secrets generated.");
    }

    startAutoProtocol() {
        this.log("АВТО-ЗАПУСК АУКЦИОНА...");
        this.startKeyGeneration();
    }

    startKeyGeneration() {
        this.log("--- PHASE 1: Key Generation ---");
        this.state.finalKeys = { K: [], F: [], C: [] };
        
        const packetK = {}; const packetF = {}; const packetC = {};

        for (let targetIdx = 0; targetIdx < this.n; targetIdx++) {
            packetK[targetIdx] = []; packetF[targetIdx] = []; packetC[targetIdx] = [];
            for (let j = 0; j < this.k; j++) {
                const al_i_j = this.state.secrets.a[targetIdx][j];
                let sumOther = 0n;
                for (let u = 0; u < this.n; u++) {
                    if (u !== targetIdx) sumOther += this.state.secrets.a[u][j];
                }
                const expK = MathUtils.mod(al_i_j - sumOther, this.order);
                const expF = MathUtils.mod(((BigInt(2*this.n - 3) * al_i_j) - sumOther), this.order);
                const expC = MathUtils.mod(al_i_j - sumOther, this.order);
                const myE = this.state.secrets.e[j];
                const myE2 = MathUtils.modPow(myE, 2n, this.order);

                packetK[targetIdx].push(MathUtils.modPow(this.g, MathUtils.modMult(expK, myE, this.order), this.p));
                packetF[targetIdx].push(MathUtils.modPow(this.g, MathUtils.modMult(expF, myE2, this.order), this.p));
                packetC[targetIdx].push(MathUtils.modPow(this.g, MathUtils.modMult(expC, myE2, this.order), this.p));
            }
        }

        this.sendForward({ step: "KEYGEN_RING", types: ["K", "F"], origin_idx: this.myIdx, path_len: 0, data: { K: packetK, F: packetF } });
        this.sendBackward({ step: "KEYGEN_RING", types: ["C"], origin_idx: this.myIdx, path_len: 0, data: { C: packetC } });
        
        this.checkKeyGenComplete();
    }

    handleKeyGenRingMsg(msg) {
        const payload = msg.payload;
        const dataMap = payload.data;
        
        const parseBigInts = (obj) => {
            if (typeof obj === 'string') return BigInt(obj);
            if (Array.isArray(obj)) return obj.map(parseBigInts);
            if (typeof obj === 'object' && obj !== null) {
                const res = {}; for (let k in obj) res[k] = parseBigInts(obj[k]); return res;
            } return obj;
        };
        const parsedData = parseBigInts(dataMap);
        const currentPathLen = payload.path_len + 1;

        for (const type of payload.types) {
            const typeData = parsedData[type];
            for (let targetIdxStr in typeData) {
                const vals = typeData[targetIdxStr];
                const newVals = [];
                for (let j = 0; j < this.k; j++) {
                    const myE = this.state.secrets.e[j];
                    let exp = (type === "F" || type === "C") ? MathUtils.modPow(myE, 2n, this.order) : myE;
                    newVals.push(MathUtils.modPow(vals[j], exp, this.p));
                }
                typeData[targetIdxStr] = newVals;
            }
        }

        if (currentPathLen === this.n - 1) {
            for (let targetIdx = 0; targetIdx < this.n; targetIdx++) {
                const targetId = this.participants[targetIdx];
                const sharePayload = {};
                for (const type of payload.types) sharePayload[type] = parsedData[type][targetIdx];
                
                if (targetId === this.myUserId) {
                    this.handleFinalKeyShare({ sender_id: this.myUserId, payload: { origin_idx: payload.origin_idx, data: sharePayload } });
                } else {
                    this.sendDirect(targetId, { step: "KEYGEN_FINAL_SHARE", origin_idx: payload.origin_idx, data: sharePayload });
                }
            }
        } else {
            payload.path_len = currentPathLen;
            payload.data = parsedData;
            payload.types.includes("C") ? this.sendBackward(payload) : this.sendForward(payload);
        }
    }

    handleFinalKeyShare(msg) {
        const payload = msg.payload;
        const originIdx = payload.origin_idx;
        
        let data = payload.data;
        const parseBigInts = (obj) => {
            if (typeof obj === 'string') return BigInt(obj);
            if (Array.isArray(obj)) return obj.map(parseBigInts);
            if (typeof obj === 'object') { const res = {}; for (let k in obj) res[k] = parseBigInts(obj[k]); return res; } return obj;
        };
        data = parseBigInts(data);

        if (data.K) this.state.keyShares.K[originIdx] = data.K;
        if (data.F) this.state.keyShares.F[originIdx] = data.F;
        if (data.C) this.state.keyShares.C[originIdx] = data.C;

        this.log(`Получена часть ключа от процесса #${originIdx}`);

        this.checkKeyGenComplete();
    }

    checkKeyGenComplete() {
        const isComplete = (arr) => arr.every(v => v !== null);

        if (isComplete(this.state.keyShares.K) && 
            isComplete(this.state.keyShares.F) && 
            isComplete(this.state.keyShares.C)) {
            
            if (this.state.finalKeys.K.length > 0) return;

            this.log("Все части ключей получены!");
            
            for (let j = 0; j < this.k; j++) {
                let prodK = 1n, prodF = 1n, prodC = 1n;
                for (let u = 0; u < this.n; u++) {
                    prodK = MathUtils.modMult(prodK, this.state.keyShares.K[u][j], this.p);
                    prodF = MathUtils.modMult(prodF, this.state.keyShares.F[u][j], this.p);
                    prodC = MathUtils.modMult(prodC, this.state.keyShares.C[u][j], this.p);
                }
                this.state.finalKeys.K.push(prodK);
                this.state.finalKeys.F.push(prodF);
                this.state.finalKeys.C.push(prodC);
            }
            
            console.log("FINAL KEYS GENERATED:", this.state.finalKeys);
            
            this.log("Фаза 1 (KeyGen) завершена.");
            
            this.log("Авто-переход к Commitment...");
            setTimeout(() => {
                this.startBidCommitment(this.initialBid);
            }, 1000);
        }
    }

    startBidCommitment(bid) {
        const bidBigInt = BigInt(bid);
        this.state.myBid = bidBigInt;
        this.log(`--- PHASE 2: Commitment (${bid}) ---`);

        const c0 = this.state.secrets.c[0];
        const exp = MathUtils.modMult(bidBigInt, c0, this.order);
        const initialVal = MathUtils.modPow(this.g, exp, this.p);

        this.sendForward({ step: "BID_COMMITMENT_CALC", owner: this.myUserId, calc_step: 1, data: initialVal });
    }

    handleCommitmentMsg(msg) {
        const payload = msg.payload;
        let val = BigInt(payload.data);
        const step = payload.calc_step;

        if (payload.owner === this.myUserId) return;

        const myC = this.state.secrets.c[step];
        val = MathUtils.modPow(val, myC, this.p);

        if (step === this.n - 1) {
            const targetUser = String(payload.owner);
            this.state.commitments[targetUser] = val;
            
            this.log(`Я вычислил финальный P для User ${targetUser}: ${val}`);
            this.sendBroadcast({ step: "COMMITMENT_PUBLISH", target_user: targetUser, final_data: val });
        } else {
            payload.calc_step = step + 1;
            payload.data = val;
            this.sendForward(payload);
        }
    }

    startBidSharing() {
        this.log("--- PHASE 3: Bid Sharing ---");
        this.state.sharing.generatedB = {}; 

        this.participants.forEach((targetId, targetIdx) => {
            const dataToSend = this.state.secrets.a[targetIdx];
            if (targetId === this.myUserId) {
                if (!this.state.sharing.receivedA[this.myUserId]) {
                    this.handleShareAMsg({ sender_id: this.myUserId, payload: { data: dataToSend } });
                }
            } else {
                this.sendDirect(targetId, { step: "SHARE_A", data: dataToSend });
            }
        });
        
        this.log("Отправлены части секрета 'a'.");
    }

    handleShareAMsg(msg) {
        const senderId = msg.sender_id;
        let values = msg.payload.data;
        if (typeof values[0] === 'string') values = values.map(v => BigInt(v));

        this.state.sharing.receivedA[senderId] = values;
        
        if (Object.keys(this.state.sharing.receivedA).length === this.n) {
            this.log(`Получены все секреты 'a'. Вычисляю Y...`);
            this.calculateYAndDistributeBid();
        }
    }

    calculateYAndDistributeBid() {
        this.state.sharing.Y = [];
        for (let j = 0; j < this.k; j++) {
            let sum = 0n;
            this.participants.forEach(pid => { sum = (sum + this.state.sharing.receivedA[pid][j]) % this.order; });
            this.state.sharing.Y.push(sum);
        }

        console.log("Calculated Y:", this.state.sharing.Y);

        const mySharesToSend = {}; 
        for(let i=0; i<this.n; i++) mySharesToSend[this.participants[i]] = [];

        for (let j = 0; j < this.k; j++) {
            const bit = (this.state.myBid >> BigInt(this.k - 1 - j)) & 1n;
            const Y_val = this.state.sharing.Y[j];
            const targetSum = (bit === 1n) ? Y_val : MathUtils.mod(-Y_val, this.order);

            let currentSum = 0n;
            const shares = [];
            for (let i = 0; i < this.n - 1; i++) {
                const r = MathUtils.randRange(1n, this.order);
                shares.push(r);
                currentSum = (currentSum + r) % this.order;
            }
            shares.push(MathUtils.mod(targetSum - currentSum, this.order));
            
            for (let i = 0; i < this.n; i++) mySharesToSend[this.participants[i]].push(shares[i]);
        }

        this.state.sharing.generatedB = mySharesToSend;

        this.participants.forEach((targetId) => {
            const sharesForUser = mySharesToSend[targetId];
            if (targetId === this.myUserId) {
                this.handleShareBMsg({ sender_id: this.myUserId, payload: { data: sharesForUser } });
            } else {
                this.sendDirect(targetId, { step: "SHARE_B", data: sharesForUser });
            }
        });
        
        this.log("Ставка разделена и доли сохранены.");
    }

    handleShareBMsg(msg) {
        const senderId = msg.sender_id;
        let values = msg.payload.data;
        if (typeof values[0] === 'string') values = values.map(v => BigInt(v));

        this.state.sharing.receivedB[senderId] = values;
        
        const receivedCount = Object.keys(this.state.sharing.receivedB).length;
        this.log(`Получена доля ставки от User ${senderId} (${receivedCount}/${this.n})`);

        if (receivedCount === this.n) {
            this.log("Фаза 3 завершена.");
            
            if (!this.state.priceDetermStarted) {
                this.state.priceDetermStarted = true;
                this.log("Авто-переход к определению цены...");
                setTimeout(() => this.startPriceDetermination(), 1000);
            }
        }
    }

    startPriceDetermination() {
        this.log("--- PHASE 4: Определение цены ---");
        this.state.price.currentBit = 0;
        this.state.price.results = [];
        this.state.price.isFinished = false;
        this.processNextBit();
    }

    processNextBit() {
        const bit = this.state.price.currentBit;
        if (bit >= this.k) {
            this.finishAuction();
            return;
        }
        
        this.log(`>>> Бит #${bit}`);

        let S_j = 0n;
        for (let uid in this.state.sharing.receivedB) {
            S_j = (S_j + this.state.sharing.receivedB[uid][bit]) % this.order;
        }
        S_j = MathUtils.mod(S_j, this.order);

        const myE = this.state.secrets.e[bit];
        const myE3 = MathUtils.modPow(myE, 3n, this.order);
        const valB = MathUtils.modPow(this.g, MathUtils.modMult(S_j, myE, this.order), this.p);
        const valP = MathUtils.modPow(this.g, MathUtils.modMult(S_j, myE3, this.order), this.p);

        this.sendForward({ step: "CALC_BP_RING", bit: bit, type: "B", origin_idx: this.myIdx, path_len: 0, data: valB });
        this.sendBackward({ step: "CALC_BP_RING", bit: bit, type: "P", origin_idx: this.myIdx, path_len: 0, data: valP });
        
        if (this.state.price.storage[bit].bp_calculated) {
            this.prepareAndShareD(bit);
        }
    }

    handleBPRingMsg(msg) {
        const payload = msg.payload;
        if (payload.bit !== this.state.price.currentBit) return;

        let val = BigInt(payload.data);
        const myE = this.state.secrets.e[payload.bit];
        let exp = (payload.type === "P") ? MathUtils.modPow(myE, 3n, this.order) : myE;
        val = MathUtils.modPow(val, exp, this.p);

        if (payload.path_len + 1 === this.n - 1) {
            this.sendBroadcast({ step: "BP_PUBLISH", bit: payload.bit, type: payload.type, val: val });
        } else {
            payload.path_len++; payload.data = val;
            payload.type === "P" ? this.sendBackward(payload) : this.sendForward(payload);
        }
    }

    handleBPPublish(msg) {
        const payload = msg.payload;
        const bit = payload.bit;
        const val = BigInt(payload.val);
        const store = this.state.price.storage[bit];
        if (!store) return;

        payload.type === "B" ? store.tempB[msg.sender_id] = val : store.tempP[msg.sender_id] = val;
        this.checkIfBPComplete(bit);
    }

    checkIfBPComplete(bit) {
        const store = this.state.price.storage[bit];
        if (Object.keys(store.tempB).length === this.n && Object.keys(store.tempP).length === this.n) {
            if (!store.bp_calculated) {
                store.bp_calculated = true; 
                let totalB = 1n; for (let uid in store.tempB) totalB = MathUtils.modMult(totalB, store.tempB[uid], this.p);
                let totalP = 1n; for (let uid in store.tempP) totalP = MathUtils.modMult(totalP, store.tempP[uid], this.p);
                store.finalB = totalB; store.finalP = totalP;
                
                console.group(`Calculated Full B and P for Bit ${bit}`);
                console.log(`Final B = ${totalB}`);
                console.log(`Final P = ${totalP}`);
                console.groupEnd();
                
                if (bit === this.state.price.currentBit) this.prepareAndShareD(bit);
            }
        }
    }

    updateFutureShares(currentBit, targetSign) {
        for (let w = currentBit + 1; w < this.k; w++) {
            const Y_w = this.state.sharing.Y[w];
            const targetTotal = (targetSign === 1) ? Y_w : MathUtils.mod(-Y_w, this.order);
            let sumOthers = 0n;
            this.participants.forEach(pid => {
                if (pid !== this.myUserId) sumOthers = (sumOthers + this.state.sharing.generatedB[pid][w]) % this.order;
            });
            const b_new = MathUtils.mod(targetTotal - sumOthers, this.order);
            this.state.sharing.generatedB[this.myUserId][w] = b_new;
            this.state.sharing.receivedB[this.myUserId][w] = b_new;
        }
        this.log(`Обновлены доли для битов > ${currentBit} (Target: ${targetSign > 0 ? 'Y' : '-Y'})`);
    }

    prepareAndShareD(bit) {
        const store = this.state.price.storage[bit];
        const B = store.finalB;
        const myK = this.state.finalKeys.K[bit];
        const useFake = (myK === B);
        
        if (useFake) this.updateFutureShares(bit, 1);
        const target = useFake ? this.state.finalKeys.F[bit] : this.state.finalKeys.C[bit];
        
        const d_shares = []; let prod = 1n;
        for (let i = 0; i < this.n - 1; i++) {
            const r = MathUtils.randRange(1n, this.p); 
            d_shares.push(r); prod = MathUtils.modMult(prod, r, this.p);
        }
        d_shares.push(MathUtils.modMult(target, MathUtils.modInverse(prod, this.p), this.p));

        this.participants.forEach((uid, idx) => {
            const payload = { step: "SHARE_D", bit: bit, val: d_shares[idx] };
            uid === this.myUserId ? this.handleShareDMsg({ sender_id: this.myUserId, payload: payload }) : this.sendDirect(uid, payload);
        });
    }

    handleShareDMsg(msg) {
        const payload = msg.payload;
        if (!this.state.price.storage[payload.bit]) return;
        this.state.price.storage[payload.bit].receivedD[msg.sender_id] = BigInt(payload.val);
        if (payload.bit === this.state.price.currentBit) this.checkIfDComplete(payload.bit);
    }

    checkIfDComplete(bit) {
        const store = this.state.price.storage[bit];
        if (Object.keys(store.receivedD).length === this.n && !store.d_calc_started) {
            store.d_calc_started = true;
            this.startCalcDRing(bit);
        }
    }

    startCalcDRing(bit) {
        const store = this.state.price.storage[bit];
        const myE = this.state.secrets.e[bit];
        let valD = 1n;
        for (let uid in store.receivedD) valD = MathUtils.modMult(valD, MathUtils.modPow(store.receivedD[uid], myE, this.p), this.p);
        this.sendForward({ step: "CALC_D_RING", bit: bit, origin_idx: this.myIdx, path_len: 0, data: valD });
    }

    handleDRingMsg(msg) {
        const payload = msg.payload;
        if (payload.bit !== this.state.price.currentBit) return;
        let val = MathUtils.modPow(BigInt(payload.data), this.state.secrets.e[payload.bit], this.p);
        
        if (payload.path_len + 1 === this.n - 1) {
            this.sendBroadcast({ step: "D_PUBLISH", bit: payload.bit, val: val });
        } else {
            payload.path_len++; payload.data = val; this.sendForward(payload);
        }
    }

    handleDPublish(msg) {
        const payload = msg.payload;
        const bit = payload.bit;
        if (!this.state.price.storage[bit]) return;
        this.state.price.storage[bit].tempFinalD[msg.sender_id] = BigInt(payload.val);
        if (bit === this.state.price.currentBit) this.checkIfFinalDComplete(bit);
    }

    checkIfFinalDComplete(bit) {
        const store = this.state.price.storage[bit];
        if (Object.keys(store.tempFinalD).length === this.n && !store.final_d_processed) {
            store.final_d_processed = true;
            let finalD = 1n;
            for(let uid in store.tempFinalD) finalD = MathUtils.modMult(finalD, store.tempFinalD[uid], this.p);
            store.finalD = finalD;

            console.log(`D[${bit}] (Final) = ${finalD}`);
            this.log(`(Bit ${bit}) Calculated D=${finalD}`);
            
            this.determineBitResult(bit);
        }
    }

    determineBitResult(bit) {
        const store = this.state.price.storage[bit];
        const P = store.finalP;
        const D = store.finalD;
        const checkVal = MathUtils.modPow(P, BigInt(this.n - 2), this.p);
        
        let resultBit = 1;
        if (D === checkVal) resultBit = 0;
        
        this.log(`🏁 Bit ${bit} resolved: ${resultBit} (D=${D} vs Check=${checkVal})`);

        this.state.price.results[bit] = resultBit;

        if (resultBit === 1) {
            let b_sum = 0n;
            this.participants.forEach(pid => { b_sum = (b_sum + this.state.sharing.generatedB[pid][bit]) % this.order; });
            b_sum = MathUtils.mod(b_sum, this.order);
            const negY = MathUtils.mod(-this.state.sharing.Y[bit], this.order);
            if (b_sum === negY) this.updateFutureShares(bit, -1);
        }
        
        if (bit === this.state.price.currentBit) {
            this.state.price.currentBit++;
            setTimeout(() => this.processNextBit(), 500);
        }
    }

    finishAuction() {
        if (this.state.price.isFinished) return;
        this.state.price.isFinished = true;
        
        let price = 0;
        for (let b of this.state.price.results) price = (price << 1) | b;
        this.log(`Цена вычислена: ${price}`);

        setTimeout(() => this.startFinalPriceVerification(price), 1000);
    }

    startFinalPriceVerification(priceInt) {
        this.log("--- PHASE 5: Верификация ---");
        const c0 = this.state.secrets.c[0];
        const initialVal = MathUtils.modPow(this.g, MathUtils.modMult(BigInt(priceInt), c0, this.order), this.p);
        this.sendForward({ step: "VERIFY_PRICE_CALC", owner: this.myUserId, calc_step: 1, data: initialVal });
    }

    handleVerifyPriceCalc(msg) {
        const payload = msg.payload;
        let val = BigInt(payload.data);
        if (payload.owner === this.myUserId) return;

        val = MathUtils.modPow(val, this.state.secrets.c[payload.calc_step], this.p);
        if (payload.calc_step === this.n - 1) {
            this.sendBroadcast({ step: "VERIFY_PRICE_PUBLISH", target_user: payload.owner, val_new: val });
        } else {
            payload.calc_step++; payload.data = val; this.sendForward(payload);
        }
    }

    handleVerifyPricePublish(msg) {
        const payload = msg.payload;
        const targetUser = payload.target_user;
        this.state.verification.collectedProofs[targetUser] = BigInt(payload.val_new);
        
        if (Object.keys(this.state.verification.collectedProofs).length === this.n) {
            this.finalizeVerification();
        }
    }

    finalizeVerification() {
        if (this.state.verification.isVerified) return;
        this.state.verification.isVerified = true;

        let matchFound = false;
        for (let uid of this.participants) {
            const P_new = this.state.verification.collectedProofs[uid];
            const P_old = this.state.commitments[String(uid)];
            if (P_new && P_old && P_new === P_old) matchFound = true;
        }

        if (matchFound) {
            this.log("Верификация успешна!");
            setTimeout(() => this.determineWinner(), 1000);
        } else {
            this.log("Ошибка верификации.");
            alert("Ошибка верификации цены!");
        }
    }

    determineWinner() {
        this.log("--- PHASE 6: Winner Determination ---");
        let j_prime = -1;
        for (let j = this.k - 1; j >= 0; j--) {
            if (this.state.price.results[j] === 0) { j_prime = j; break; }
        }

        if (j_prime === -1) {
            this.log("Нет победителя (цена = MAX)."); return;
        }

        const Bj_prime = this.state.price.storage[j_prime].finalB;
        if (this.state.finalKeys.K[j_prime] === Bj_prime) {
            this.log("Я ПОБЕДИТЕЛЬ!");
            this.sendBroadcast({ step: "WINNER_PROOF_PUBLISH", j_prime: j_prime, proof_key: this.state.finalKeys.K[j_prime] });
        }
    }

    handleWinnerProof(msg) {
        const payload = msg.payload;
        const senderId = msg.sender_id;
        const j_prime = payload.j_prime;
        const proofKey = BigInt(payload.proof_key);
        
        const store = this.state.price.storage[j_prime];
        if (!store || !store.finalB) return;
        const Bj_prime = store.finalB;

        if (proofKey === Bj_prime) {
            if (!this.state.winnerFound) {
                this.state.winnerFound = true;
                
                let price = 0; 
                for (let b of this.state.price.results) price = (price << 1) | b;
                
                this.log(`ПОБЕДИТЕЛЬ ОПРЕДЕЛЕН: User ${senderId}`);
                
                if (this.onWinnerCallback) {
                    this.onWinnerCallback({
                        winnerId: senderId,
                        price: price,
                        isMe: (senderId == this.myUserId)
                    });
                }
            }
        } else {
            console.warn(`[Winner Verification] Fake claim from User ${senderId}`);
        }
    }
    
    onMessage(msg) {
        if (msg.type !== "PROTOCOL_MSG") return;
        const payload = msg.payload;

        switch (payload.step) {
            case "KEYGEN_RING": this.handleKeyGenRingMsg(msg); break;
            case "KEYGEN_FINAL_SHARE": this.handleFinalKeyShare(msg); break;
            case "BID_COMMITMENT_CALC": this.handleCommitmentMsg(msg); break;
            case "COMMITMENT_PUBLISH":
                const uid = String(payload.target_user);
                this.state.commitments[uid] = BigInt(payload.final_data);
                this.log(`📢 Commitment User ${uid} saved.`);
                if (Object.keys(this.state.commitments).length === this.n && !this.state.sharingStarted) {
                    this.state.sharingStarted = true;
                    this.log("⏳ Авто-переход к Sharing...");
                    setTimeout(() => this.startBidSharing(), 1000);
                }
                break;
            case "SHARE_A": this.handleShareAMsg(msg); break;
            case "SHARE_B": this.handleShareBMsg(msg); break;
            case "CALC_BP_RING": this.handleBPRingMsg(msg); break;
            case "BP_PUBLISH": this.handleBPPublish(msg); break;
            case "SHARE_D": this.handleShareDMsg(msg); break;
            case "CALC_D_RING": this.handleDRingMsg(msg); break;
            case "D_PUBLISH": this.handleDPublish(msg); break;
            case "VERIFY_PRICE_CALC": this.handleVerifyPriceCalc(msg); break;
            case "VERIFY_PRICE_PUBLISH": this.handleVerifyPricePublish(msg); break;
            case "WINNER_PROOF_PUBLISH": this.handleWinnerProof(msg); break;
        }
    }
}