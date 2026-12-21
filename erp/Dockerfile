FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential libpq-dev libldap2-dev libsasl2-dev libmagic1 libxml2-dev libxslt1-dev libssl-dev libjpeg-dev zlib1g-dev ca-certificates fonts-dejavu-core poppler-utils tesseract-ocr tesseract-ocr-eng wkhtmltopdf && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY erp/ODOO_REVISION .
RUN git init odoo && git -C odoo remote add origin https://github.com/odoo/odoo.git && git -C odoo fetch --depth 1 origin "$(cat ODOO_REVISION)" && git -C odoo checkout --detach FETCH_HEAD && test "$(git -C odoo rev-parse HEAD)" = "$(cat ODOO_REVISION)" && rm -rf odoo/.git
COPY erp/addons /srv/addons
COPY custom_addons /srv/custom_addons
COPY erp/oca-requirements.txt /srv/oca-requirements.txt
RUN pip install --no-cache-dir -r odoo/requirements.txt \
    && pip install --no-cache-dir --no-deps --target=/srv/oca -r /srv/oca-requirements.txt \
    && pip install --no-cache-dir google-genai openpyxl pypdf python-docx \
    && useradd --create-home --uid 11001 orbit && mkdir /data && chown orbit /data
COPY erp/scripts /srv/scripts
RUN pip install --no-cache-dir pdfminer.six==20260107 && pip check
USER orbit
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python","/srv/scripts/launch.py"]
