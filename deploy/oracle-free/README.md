# KIRO AI — Oracle Cloud Always Free deployment

This deployment runs LibreChat on an Oracle Cloud Always Free Ampere VM and uses MongoDB Atlas plus the Qwen endpoint configured in the repository's `librechat.yaml`.

## Important cost guardrails
- Create only resources explicitly labeled **Always Free Eligible**.
- For Ampere A1, stay within **2 OCPUs and 12 GB RAM total** and the included block-volume allowance.
- Do not enable Pay As You Go or create paid resources.
- Oracle may reclaim an Always Free compute instance if it meets its idle-instance criteria for seven days.
- Oracle account signup generally requires a valid card for identity verification. A temporary authorization hold may occur.

## 1. Create the VM in Oracle Cloud
1. Sign up at https://www.oracle.com/cloud/free/.
2. Choose a home region with available capacity.
3. Create a Compute VM using an **Always Free Eligible** Ubuntu image and shape **VM.Standard.A1.Flex**.
4. Allocate 2 OCPUs and 12 GB memory (or less), and a boot volume within the Always Free allowance.
5. Assign a public IPv4 address. Do not select paid shapes, paid images, or paid add-ons.
6. Save the VM public IP and download the SSH private key securely.

## 2. Allow the VM to reach MongoDB Atlas
In Atlas, add only the VM's public IPv4 address to the project's Network Access IP Access List. Do not use 0.0.0.0/0.
Confirm the existing `kiro_app` database user has readWrite access to the `LibreChat` database. Use its current password in the connection string below; do not put secrets in GitHub.

## 3. Install Docker on Ubuntu
SSH into the VM, then run:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
newgrp docker
```

## 4. Get the project and configure secrets
```bash
git clone -b kiro-ai-dev https://github.com/hkyrw0599-cpu/LibreChat.git
cd LibreChat/deploy/oracle-free
cp .env.example .env
nano .env
```

Set:
- `MONGO_URI`: Atlas connection string for database `LibreChat`, with the existing `kiro_app` password URL-encoded where necessary.
- `GROQ_API_KEY`: your Groq API key.
- `DOMAIN_CLIENT` and `DOMAIN_SERVER`: initially `http://PUBLIC_IP:3080`.

Keep `.env` private. Never commit it or send its contents in chat.

## 5. Open the network port
In the Oracle VCN security list or network security group, allow inbound TCP port **3080** from the internet. Also ensure Ubuntu's firewall permits it if enabled.

## 6. Build and start KIRO AI
From `LibreChat/deploy/oracle-free`:

```bash
docker compose up -d --build
docker compose logs -f --tail=100 librechat
```

Open `http://PUBLIC_IP:3080`. The first build can take several minutes. Verify the login page loads, create an account, then send a test message using the Qwen3 (Groq) model.

## Updating
```bash
cd ~/LibreChat
git pull origin kiro-ai-dev
cd deploy/oracle-free
docker compose up -d --build
```

## HTTPS
This initial guide exposes HTTP on port 3080. Before using it for real accounts or sensitive chats, put it behind HTTPS (for example, a domain routed through Cloudflare Tunnel or a reverse proxy with a valid certificate). Do not enter sensitive information over plain HTTP.
