# CI/CD deploy sorunu: SSH bağlantısı (Aralık 2026)

Durum: **açık.** Workflow tarafı düzeltildi. Kalan adım, CI anahtarının `ssh.turguz.app` geçidine kaydedilmesi.

## Belirti

`CI/CD` iş akışındaki `Deploy (Production)` işi, `main` dalına yapılan her push'ta düşüyor. Test & Build geçiyor. Hata zamanla değişti:

| Sıra | Hata | Sebep | Durum |
|---|---|---|---|
| 1 | `unknown option -- -` (ssh, çıkış 255) | `DEPLOY_TARGET` sırrına hedef yerine `-` ile başlayan çok satırlı bir değer girilmişti (büyük ihtimalle özel anahtar). ssh bunu seçenek sandı. | PR #16 + sır düzeltildi |
| 2 | `DEPLOY_TARGET sırrı geçersiz` | PR #16'nın eklediği doğrulama aynı yanlış değeri yakaladı | Sır düzeltildi |
| 3 | `Could not resolve hostname ptyp` | `DEPLOY_JUMP_HOST` boştu. ssh `ptyp` adresine geçitsiz bağlanmaya çalıştı. | Sır eklendi |
| 4 | `Host key verification failed` | `-J` ile açılan jump bağlantısı komut satırındaki `-o StrictHostKeyChecking=...` ayarını almıyor. `ssh-keyscan` de `user@` içeren değerle çalışmıyordu. | PR #17 |
| 5 | `Permission denied (publickey)` + `Connection closed by UNKNOWN port 65535` | **Geçit (`ssh.turguz.app`) CI anahtarını tanımıyor.** | **Açık** |

## Kök neden (açık olan)

`ssh.turguz.app` sadece geçiş için kullanılan, shell vermeyen bir geçit. Şu mesajla shell'i reddediyor:

```
Bu adres yalniz sunuculara gecis icindir: ssh -J ssh.turguz.app turguz@<sunucu-adi>.ssh.turguz.app
```

Geçit, jump adımında anahtarı kendisi doğruluyor. Ahmet'in kişisel anahtarı orada kayıtlı olduğu için elle bağlantı çalışıyor. GitHub Actions'ın kullandığı `ptyp-github-actions` anahtarı ise kayıtlı değil. Logda geçidin host key'i eklendikten hemen sonra `Permission denied` geliyor ve `ptyp` sunucusuna hiç ulaşılmıyor.

## Workflow'da yapılan düzeltmeler

- **PR #16** `fix(ci): deploy adımında ssh hedefini temizle ve doğrula`
  - `DEPLOY_TARGET` / `DEPLOY_JUMP_HOST` içindeki boşluk ve satır sonları, ayrıca başa yanlışlıkla yapıştırılan `ssh ` ve `--` temizleniyor.
  - `user@host:port` biçimi `-p port` olarak çevriliyor.
  - Geçersiz değerde sırrı loga yazmadan açık bir `::error::` veriliyor.
- **PR #17** `fix(ci): jump host bağlantısında host key doğrulamasını düzelt`
  - `~/.ssh/config` içine `Host *` için `StrictHostKeyChecking` (`DEPLOY_KNOWN_HOSTS` varsa `yes`, yoksa `accept-new`) ve `BatchMode yes` yazılıyor. Böylece ayar jump adımına da uygulanıyor.
  - İşe yaramayan `ssh-keyscan` kaldırıldı.

## Doğru sır değerleri

GitHub → Settings → Secrets and variables → Actions → **Repository secrets**:

| Sır | Değer |
|---|---|
| `DEPLOY_SSH_KEY` | `ptyp-github-actions` özel anahtarı (`-----BEGIN OPENSSH PRIVATE KEY-----` ile başlar) |
| `DEPLOY_TARGET` | `turguz@ptyp.ssh.turguz.app` |
| `DEPLOY_JUMP_HOST` | `turguz@ssh.turguz.app` |
| `DEPLOY_KNOWN_HOSTS` | Boş bırak (ilk bağlantıda anahtarlar otomatik kabul edilir). Doldurulursa iki sunucunun anahtarını da içermeli. |
| `DEPLOY_APP_DIR` | İsteğe bağlı, varsayılan `~/ptyp` |

Sırlar Variables veya bir Environment altına değil, **Repository secrets** altına eklenmeli. Aksi halde workflow'a boş gelir.

## Kaydedilecek public anahtar

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIiyAXpK5mv2B1cSc3HwsEhSRmyvyxjp0LEBoVr6wWTg ptyp-github-actions
```

1. **Geçide (`ssh.turguz.app`):** Shell olmadığı için `authorized_keys` dosyası ssh ile düzenlenemiyor. Anahtar, kişisel anahtarın eklendiği yoldan eklenmeli (geçidin paneli ya da yöneticisi).
2. **`ptyp` sunucusuna:**
   ```
   ssh -J ssh.turguz.app turguz@ptyp "echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIiyAXpK5mv2B1cSc3HwsEhSRmyvyxjp0LEBoVr6wWTg ptyp-github-actions' >> ~/.ssh/authorized_keys"
   ```

## Seçenekler

| Seçenek | Artı | Eksi |
|---|---|---|
| **A. CI anahtarını geçide kaydettirmek** (önerilen) | Ayrı ve tek amaçlı anahtar. Gerekirse yalnız o iptal edilir. | Geçidin yönetimine erişim ya da yöneticiden işlem gerekir. |
| B. `DEPLOY_SSH_KEY` olarak kişisel anahtarı kullanmak | Hemen çalışır, geçitte zaten kayıtlı. | Kişisel anahtar GitHub'a emanet edilir. Sızarsa geçidin arkasındaki tüm sunuculara erişim açılır ve iptal etmek kişisel erişimi de keser. |
| C. Otomatik deploy'u kapatıp elle deploy etmek | Erişim riski yok. | Her merge'den sonra elle işlem gerekir. |

## Elle deploy (yedek yol)

Otomatik deploy çalışana kadar sunucuda:

```
ssh -J ssh.turguz.app turguz@ptyp
cd ~/ptyp
git fetch -q origin && git reset --hard origin/main -q
npm run build
sudo -n systemctl restart ptyp
sudo -n systemctl restart ocr
systemctl is-active ptyp ocr
```

5 Aralık 2026 gecesi bu yolla `9fca971` sürümüne elle deploy yapıldı ve 9 migration uygulandı.

## Doğrulama

Sırlar ve anahtar kaydı tamamlanınca Actions'ta son `CI/CD` çalışması için **Re-run failed jobs** seçilir. Başarılı bir çalışmanın logunda `Permanently added 'ssh.turguz.app'`, ardından hedef sunucunun eklendiği satır ve `ptyp: aktif` görünür.
