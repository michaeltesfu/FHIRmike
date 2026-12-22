(function () {
    "use strict";

    const PREFIX = "emergencyready:links:v1:";
    const ITERATIONS = 600000;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    function createStore(storage, cryptoApi, appBase) {
      function randomBytes(size) {
        return cryptoApi.getRandomValues(new Uint8Array(size));
      }

      function encode(bytes) {
        return btoa(
          Array.from(new Uint8Array(bytes), b =>
            String.fromCharCode(b)
          ).join("")
        );
      }

      function decode(value) {
        return Uint8Array.from(atob(value), c => c.charCodeAt(0));
      }

      function validatePassphrase(passphrase) {
        if (
          typeof passphrase !== "string" ||
          passphrase.length < 12
        ) {
          throw new Error(
            "Use a management passphrase of at least 12 characters."
          );
        }
      }

      async function deriveKey(passphrase, salt) {
        validatePassphrase(passphrase);

        const material = await cryptoApi.subtle.importKey(
          "raw",
          encoder.encode(passphrase),
          "PBKDF2",
          false,
          ["deriveKey"]
        );

        return cryptoApi.subtle.deriveKey(
          {
            name: "PBKDF2",
            salt: salt,
            iterations: ITERATIONS,
            hash: "SHA-256"
          },
          material,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"]
        );
      }

      async function scopeFor(serverUrl, patientId) {
        if (!serverUrl || !patientId) {
          throw new Error("Patient context is unavailable.");
        }

        const identity = JSON.stringify([
          appBase,
          String(serverUrl).replace(/\/+$/, ""),
          String(patientId)
        ]);

        const digest = await cryptoApi.subtle.digest(
          "SHA-256",
          encoder.encode(identity)
        );

        return PREFIX +
          Array.from(new Uint8Array(digest), b =>
            b.toString(16).padStart(2, "0")
          ).join("") + ":";
      }

      function validateScope(scope) {
        if (
          !/^emergencyready:links:v1:[a-f0-9]{64}:$/.test(scope)
        ) {
          throw new Error("Invalid management context.");
        }
      }

      function validateRecord(record) {
        if (
          !record ||
          typeof record.id !== "string" ||
          !record.id ||
          typeof record.managementToken !== "string" ||
          !record.managementToken ||
          !Number.isSafeInteger(record.exp) ||
          !Number.isSafeInteger(record.createdAt) ||
          record.createdAt <= 0 ||
          record.exp < record.createdAt
        ) {
          throw new Error("Invalid management record.");
        }
      }

      async function save(scope, record, passphrase) {
        validateScope(scope);
        validateRecord(record);

        const storageKey = scope + cryptoApi.randomUUID();
        const salt = randomBytes(16);
        const iv = randomBytes(12);
        const key = await deriveKey(passphrase, salt);

        const minimalRecord = {
          id: record.id,
          managementToken: record.managementToken,
          exp: record.exp,
          createdAt: record.createdAt
        };

        const ciphertext = await cryptoApi.subtle.encrypt(
          {
            name: "AES-GCM",
            iv: iv,
            additionalData: encoder.encode(storageKey)
          },
          key,
          encoder.encode(JSON.stringify(minimalRecord))
        );

        storage.setItem(
          storageKey,
          JSON.stringify({
            version: 1,
            salt: encode(salt),
            iv: encode(iv),
            ciphertext: encode(ciphertext)
          })
        );

        return storageKey;
      }

      async function list(scope, passphrase) {
        validateScope(scope);
        validatePassphrase(passphrase);

        const records = [];
        let locked = 0;
        const keys = [];

        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key && key.startsWith(scope)) {
            keys.push(key);
          }
        }

        for (const storageKey of keys) {
          const stored = storage.getItem(storageKey);

          if (stored === null) continue;

          try {
            const envelope = JSON.parse(stored);

            if (envelope.version !== 1) {
              throw new Error("Unsupported record version.");
            }

            const salt = decode(envelope.salt);
            const iv = decode(envelope.iv);

            if (salt.length !== 16 || iv.length !== 12) {
              throw new Error("Invalid encrypted record.");
            }

            const key = await deriveKey(passphrase, salt);

            const plaintext = await cryptoApi.subtle.decrypt(
              {
                name: "AES-GCM",
                iv: iv,
                additionalData: encoder.encode(storageKey)
              },
              key,
              decode(envelope.ciphertext)
            );

            const record = JSON.parse(
              decoder.decode(plaintext)
            );

            validateRecord(record);

            records.push({
              ...record,
              storageKey: storageKey
            });

          } catch (_) {
            locked++;
          }
        }

        records.sort((a, b) => b.createdAt - a.createdAt);

        return { records, locked };
      }
      function remove(scope, storageKey) {
        validateScope(scope);

        if (
          typeof storageKey !== "string" ||
          !storageKey.startsWith(scope)
        ) {
          throw new Error("Invalid management record.");
        }

        storage.removeItem(storageKey);
      }

      return { scopeFor, save, list, remove };
    }

    function expiryForDays(days, nowSeconds) {
        if (!["1", "30", "60", "90"].includes(days)) {
          throw new Error("Invalid access duration.");
        }

        if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) {
          throw new Error("Invalid creation time.");
        }

        const expiry = nowSeconds + Number(days) * 86400;

        if (!Number.isSafeInteger(expiry)) {
          throw new Error("Invalid expiry time.");
        }

        return expiry;
      }

      function expiryForDays(days, nowSeconds) {
        if (!["1", "30", "60", "90"].includes(days)) {
          throw new Error("Invalid access duration.");
        }

        if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) {
          throw new Error("Invalid creation time.");
        }

        const expiry = nowSeconds + Number(days) * 86400;

        if (!Number.isSafeInteger(expiry)) {
          throw new Error("Invalid expiry time.");
        }

        return expiry;
      }

      const api = { createStore, expiryForDays };

    if (typeof module !== "undefined" && module.exports) {
      module.exports = api;
    }

    if (typeof window !== "undefined") {
      window.EmergencyLinkManagement = api;
    }
  })();