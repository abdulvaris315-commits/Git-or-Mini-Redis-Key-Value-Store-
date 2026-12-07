<div align="center">
  <h1>⚙️ Mini-Redis & Git Internals</h1>
  <p><b>From-scratch implementation of an in-memory key-value database and version control object model.</b></p>
</div>

---

### 📌 Overview
Built to understand how production developer infrastructure works under the hood—covering TCP socket handling, RESP-style command parsing, in-memory hash tables, TTL expiration, and content-addressable storage.

### ✨ Key Features
- **In-Memory Key-Value Engine:** Fast `SET`, `GET`, `DEL`, and `EXISTS` operations with O(1) average lookup.
- **Key Expiration (TTL):** Passive and active expiration support via `EXPIRE` and `TTL` commands.
- **Git Object Model:** Blob hashing (SHA-1), tree construction, and commit snapshot tracking.
- **Zero External Frameworks:** Built using core standard libraries for full control over memory and I/O.

### 🚀 Quick Start
```bash
git clone https://github.com/abdulvaris315-commits/Git-or-Mini-Redis-Key-Value-Store-.git
cd Git-or-Mini-Redis-Key-Value-Store-
```
