import { pptxToHtml } from '@jvmr/pptx-to-html';
import { renderAsync } from 'docx-preview';
window.inkPreview = { pptxToHtml, renderDocx: renderAsync };
