# Hostinger VPS par install (step by step)

Ek dafa ka kaam, taqreeban 20 minute.

## Aap ko pehle se chahiye
- Hostinger **VPS (KVM 1 ya KVM 2)** par **Ubuntu 24.04**
- Ek **domain** (optional; baad mein bhi lag sakta hai)
- GitHub ka ek **token** (neeche step 2)

## 1. Domain ko VPS se jorein (agar domain hai)
hPanel → **Domains** → apna domain → **DNS / Nameservers** → **DNS records**:
- Type **A**, Name **@**, Points to: **VPS ka IP** (hPanel → VPS → Overview mein likha hai)
- Agar `app.aapkadomain.pk` jaisa subdomain chahiye: Type **A**, Name **app**, wohi IP

DNS lagne mein 5 minute se kuch ghante lag sakte hain.

## 2. GitHub token banayein (sirf code download karne ke liye)
1. https://github.com/settings/personal-access-tokens/new kholein
2. **Token name:** `vps-install` · **Expiration:** 30 days
3. **Repository access:** *Only select repositories* → **school-saas**
4. **Permissions → Repository permissions → Contents:** *Read-only*
5. **Generate token** dabayein aur token copy kar lein (`github_pat_...`). Yeh kisi ko na bhejein.

## 3. VPS ka terminal kholein
hPanel → **VPS** → apna server → upar **Browser terminal** (ya "Terminal") dabayein.

## 4. Yeh ek command paste karein
```
apt-get update -y && apt-get install -y git && read -rsp "GitHub token: " GT && echo && git clone "https://x-access-token:${GT}@github.com/Wajihashoaib317/school-saas" /opt/school-saas && git -C /opt/school-saas remote set-url origin https://github.com/Wajihashoaib317/school-saas && unset GT && bash /opt/school-saas/deploy/install.sh
```
- **GitHub token:** paste karein (screen par nazar nahi aayega, yeh normal hai) → Enter
- **Domain:** apna domain likhein, ya domain na ho to sirf Enter
- **Super Admin email:** apna email

10–15 minute baad hara **✔ School SaaS is installed and running!** aur login details nazar aayengi.

## Baad mein update karna
GitHub par naya code aaye to:
```
bash /opt/school-saas/deploy/update.sh
```

## Madad
- Login details: `cat /root/school-saas-credentials.txt`
- App ke logs: `journalctl -u school-api -n 50` aur `journalctl -u school-web -n 50`
- Restart: `systemctl restart school-api school-web`
- Backups: har roz `/var/backups/school-saas` mein (14 din tak)
