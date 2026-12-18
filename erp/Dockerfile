FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential libpq-dev libldap2-dev libsasl2-dev libmagic1 libxml2-dev libxslt1-dev libssl-dev libjpeg-dev zlib1g-dev ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY ODOO_REVISION .
RUN git init odoo && git -C odoo remote add origin https://github.com/odoo/odoo.git && git -C odoo fetch --depth 1 origin "$(cat ODOO_REVISION)" && git -C odoo checkout --detach FETCH_HEAD && test "$(git -C odoo rev-parse HEAD)" = "$(cat ODOO_REVISION)" && rm -rf odoo/.git
RUN pip install --no-cache-dir -r odoo/requirements.txt && useradd --create-home --uid 11001 orbit && mkdir /data && chown orbit /data
COPY addons /srv/addons
COPY scripts /srv/scripts
USER orbit
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python","/srv/scripts/launch.py"]
