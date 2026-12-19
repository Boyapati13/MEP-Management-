/** @odoo-module **/
import {Component, useRef, useState, onWillUnmount, xml} from "@odoo/owl";
import {registry} from "@web/core/registry";
import {loadJS} from "@web/core/assets";
import {standardFieldProps} from "@web/views/fields/standard_field_props";

const lib = "/mep_execution/static/lib/";
export class DrawingStudio extends Component {
    static props = {...standardFieldProps};
    static template = xml`
      <section class="w-100">
        <div class="d-flex flex-wrap gap-2 my-2">
          <button type="button" class="btn btn-primary" t-on-click="open" t-att-disabled="state.busy">Open saved PDF</button>
          <button type="button" class="btn btn-secondary" t-on-click="undo" t-att-disabled="!state.ready">Undo stroke</button>
          <button type="button" class="btn btn-secondary" t-on-click="save" t-att-disabled="!state.ready or state.busy or props.readonly">Save marked sheet</button>
          <a t-if="props.record.data.markup and props.record.resId" t-att-href="'/web/content/mep.document/'+props.record.resId+'/markup/marked.pdf?download=true'">Download saved sheet</a>
        </div>
        <span role="status" t-esc="state.message"/>
        <canvas t-ref="sheet" aria-label="Drawing annotation surface" style="max-width:100%;touch-action:none;display:block"
          t-on-pointerdown="begin" t-on-pointermove="move" t-on-pointerup="end" t-on-pointercancel="end"/>
      </section>`;
    setup() {
        this.sheet = useRef("sheet");
        this.state = useState({ready:false, busy:false, message:""});
        this.undoStack = [];
        onWillUnmount(() => this.pdf?.destroy());
    }
    async open() {
        this.state.busy = true;
        this.state.ready = false;
        this.undoStack = [];
        try {
            const id = this.props.record.resId;
            if (!id) throw Error("Save the document before opening the PDF.");
            const pdfjs = await import(lib + "pdf.min.mjs");
            pdfjs.GlobalWorkerOptions.workerSrc = lib + "pdf.worker.min.mjs";
            await this.pdf?.destroy();
            this.pdf = await pdfjs.getDocument({url:"/web/content/mep.document/"+id+"/attachment_data",isEvalSupported:false}).promise;
            const page = await this.pdf.getPage(1);
            const normal = page.getViewport({scale:1});
            const viewport = page.getViewport({scale:1800/Math.max(normal.width,normal.height)});
            const canvas = this.sheet.el;
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
            this.state.message = "First sheet of " + this.pdf.numPages + ". Mark in red. The original PDF is retained.";
            this.state.ready = true;
        } catch (e) { this.state.message = e.message; }
        finally { this.state.busy = false; }
    }
    point(e) {
        const c = this.sheet.el, r = c.getBoundingClientRect();
        return [(e.clientX-r.left)*c.width/r.width, (e.clientY-r.top)*c.height/r.height];
    }
    begin(e) {
        if (!this.state.ready || this.props.readonly || !e.isPrimary) return;
        const c = this.sheet.el, ctx = c.getContext("2d");
        c.setPointerCapture(e.pointerId);
        if (this.undoStack.length >= 5) this.undoStack.shift();
        this.undoStack.push(ctx.getImageData(0,0,c.width,c.height));
        ctx.beginPath();
        ctx.strokeStyle = "#dc2626";
        ctx.lineWidth = 4;
        ctx.moveTo(...this.point(e));
        this.pointer = e.pointerId;
    }
    move(e) {
        if (this.pointer !== e.pointerId) return;
        const ctx = this.sheet.el.getContext("2d");
        ctx.lineTo(...this.point(e));
        ctx.stroke();
    }
    end() { this.pointer = null; }
    undo() {
        if (this.undoStack.length) this.sheet.el.getContext("2d").putImageData(this.undoStack.pop(),0,0);
    }
    async save() {
        this.state.busy = true;
        try {
            await loadJS(lib + "jspdf.umd.min.js");
            const c = this.sheet.el;
            const pdf = new window.jspdf.jsPDF({orientation:c.width>c.height?"l":"p",unit:"pt",format:[c.width,c.height]});
            pdf.addImage(c.toDataURL("image/png"),"PNG",0,0,c.width,c.height);
            await this.props.record.update({markup:pdf.output("datauristring").split(",")[1]});
            await this.props.record.save();
            this.state.message = "Saved. Review before publishing again.";
        } catch (e) { this.state.message = e.message; }
        finally { this.state.busy = false; }
    }
}
registry.category("fields").add("mep_markup",{component:DrawingStudio, supportedTypes:["binary"]});
