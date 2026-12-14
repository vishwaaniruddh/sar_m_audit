import { jsPDF } from 'jspdf'
import PptxGenJS from 'pptxgenjs'
import { evidenceUrl } from './api.js'

function fmtDateTime(value) {
  if (!value) return '—'
  return new Date(String(value).replace(' ', 'T')).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function fmtResult(result) {
  if (!result) return 'Pending'
  if (result === 'not_applicable') return 'N/A'
  return result.charAt(0).toUpperCase() + result.slice(1)
}

function blobToCanvasJpeg(blob, maxSide = 960) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
        const w = Math.max(1, Math.round((img.naturalWidth || 640) * scale))
        const h = Math.max(1, Math.round((img.naturalHeight || 480) * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.84), width: w, height: h })
      } catch (err) {
        reject(err)
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Image decode failed'))
    }
    img.src = objectUrl
  })
}

async function loadEvidenceMap(visits) {
  const allEvidence = visits.flatMap((v) => v.evidence || [])
  const map = new Map()
  const concurrency = 4
  for (let i = 0; i < allEvidence.length; i += concurrency) {
    const batch = allEvidence.slice(i, i + concurrency)
    await Promise.all(
      batch.map(async (item) => {
        try {
          const res = await fetch(evidenceUrl(item.id), { credentials: 'include' })
          if (!res.ok) return
          const blob = await res.blob()
          const normalized = await blobToCanvasJpeg(blob)
          map.set(Number(item.id), normalized)
        } catch {
          // Skip unavailable evidence image instead of aborting the full export
        }
      }),
    )
  }
  return map
}

function fitDimensions(imgW, imgH, maxW, maxH) {
  const ratio = Math.min(maxW / Math.max(1, imgW), maxH / Math.max(1, imgH))
  return { w: imgW * ratio, h: imgH * ratio }
}

export async function exportVisitsPdf(visitsInput, filename) {
  const visits = Array.isArray(visitsInput) ? visitsInput : [visitsInput]
  if (!visits.length) throw new Error('No audit records available to export.')
  const evidenceMap = await loadEvidenceMap(visits)

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 14
  const contentW = pageW - margin * 2

  visits.forEach((visit, visitIdx) => {
    if (visitIdx > 0) doc.addPage()

    let y = margin

    // Header banner
    doc.setFillColor(20, 44, 76)
    doc.roundedRect(margin, y, contentW, 24, 3, 3, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(15)
    doc.text(`${visit.site_id} — Site Audit Report`, margin + 5, y + 9.5)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9.5)
    doc.setTextColor(205, 221, 242)
    doc.text(
      `Visit ${visit.visit_code}  ·  ${visit.bank || ''}${visit.customer ? ` (${visit.customer})` : ''}  ·  Status: ${String(visit.visit_status || '').toUpperCase()}`,
      margin + 5,
      y + 17.5,
    )
    y += 29

    // Metadata box
    const answers = visit.answers || []
    const evidence = visit.evidence || []
    const passed = answers.filter((a) => a.result === 'pass').length
    const failed = answers.filter((a) => a.result === 'fail').length
    const naCount = answers.filter((a) => a.result === 'not_applicable').length

    doc.setFillColor(246, 248, 251)
    doc.setDrawColor(224, 230, 238)
    doc.roundedRect(margin, y, contentW, 30, 2.5, 2.5, 'FD')

    doc.setTextColor(30, 45, 66)
    doc.setFontSize(9)
    doc.setFont('helvetica', 'bold')
    doc.text('Location:', margin + 4, y + 6.5)
    doc.text('Auditor:', margin + 4, y + 13)
    doc.text('Check-in:', margin + 4, y + 19.5)
    doc.text('Check-out:', margin + 96, y + 19.5)
    doc.text('Summary:', margin + 4, y + 26)

    doc.setFont('helvetica', 'normal')
    const addrText = doc.splitTextToSize(
      `${visit.address || ''}${visit.city ? `, ${visit.city}` : ''}${visit.state ? `, ${visit.state}` : ''}`,
      contentW - 28,
    )[0] || '—'
    doc.text(addrText, margin + 23, y + 6.5)
    doc.text(visit.auditor_name || '—', margin + 23, y + 13)
    doc.text(
      `${fmtDateTime(visit.check_in_at)}${visit.check_in_lat ? ` (${Number(visit.check_in_lat).toFixed(4)}, ${Number(visit.check_in_lng).toFixed(4)})` : ''}`,
      margin + 23,
      y + 19.5,
    )
    doc.text(
      `${fmtDateTime(visit.check_out_at)}${visit.check_out_lat ? ` (${Number(visit.check_out_lat).toFixed(4)}, ${Number(visit.check_out_lng).toFixed(4)})` : ''}`,
      margin + 116,
      y + 19.5,
    )
    doc.text(
      `${passed} Passed  ·  ${failed} Failed  ·  ${naCount} N/A  ·  ${evidence.length} Photo${evidence.length === 1 ? '' : 's'}`,
      margin + 23,
      y + 26,
    )
    y += 35

    if (visit.incident_reported && visit.incident_notes) {
      const incLines = doc.splitTextToSize(`Incident Reported: ${visit.incident_notes}`, contentW - 8)
      const boxH = Math.max(11, incLines.length * 4.5 + 5)
      doc.setFillColor(255, 241, 236)
      doc.setDrawColor(235, 178, 168)
      doc.roundedRect(margin, y, contentW, boxH, 2, 2, 'FD')
      doc.setTextColor(175, 58, 45)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(9)
      doc.text(incLines, margin + 4, y + 6)
      y += boxH + 5
    }

    // Questions & Responses
    answers.forEach((answer, idx) => {
      const attached = evidence.filter((ev) => Number(ev.visit_answer_id) === Number(answer.id))
      const qLines = doc.splitTextToSize(`${idx + 1}. ${answer.question_text}`, contentW - 38)
      const responseStr = `Response: ${fmtResult(answer.result)}${answer.answer_value ? ` (${answer.answer_value})` : ''}${answer.notes ? `  —  Note: ${answer.notes}` : ''}`
      const rLines = doc.splitTextToSize(responseStr, contentW - 10)

      const hasLoadedImg = attached.some((ev) => evidenceMap.has(Number(ev.id)))
      const imgBlockH = hasLoadedImg ? 46 : 0
      const cardH = Math.max(18, qLines.length * 4.8 + rLines.length * 4.4 + 10 + imgBlockH)

      if (y + cardH > pageH - margin) {
        doc.addPage()
        y = margin
      }

      doc.setFillColor(255, 255, 255)
      doc.setDrawColor(220, 227, 236)
      doc.roundedRect(margin, y, contentW, cardH, 2.2, 2.2, 'FD')

      // Category & Result badge
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(102, 118, 138)
      doc.text(String(answer.category || 'CHECKLIST').toUpperCase(), margin + 4, y + 5.5)

      const badgeColor = answer.result === 'pass'
        ? [30, 130, 95]
        : answer.result === 'fail'
          ? [190, 68, 56]
          : [95, 110, 128]
      doc.setTextColor(...badgeColor)
      doc.text(fmtResult(answer.result).toUpperCase(), pageW - margin - 4, y + 5.5, { align: 'right' })

      // Question text
      doc.setTextColor(26, 40, 60)
      doc.setFontSize(10)
      doc.text(qLines, margin + 4, y + 11)

      let textBottom = y + 11 + qLines.length * 4.8
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9)
      doc.setTextColor(72, 88, 108)
      doc.text(rLines, margin + 4, textBottom)
      textBottom += rLines.length * 4.4 + 2

      // Embedded photos
      if (hasLoadedImg) {
        let imgX = margin + 4
        for (const ev of attached) {
          const loaded = evidenceMap.get(Number(ev.id))
          if (!loaded) continue
          const size = fitDimensions(loaded.width, loaded.height, 58, 38)
          if (imgX + size.w > pageW - margin - 4) break
          doc.addImage(loaded.dataUrl, 'JPEG', imgX, textBottom, size.w, size.h)
          imgX += size.w + 4
        }
      }

      y += cardH + 4
    })
  })

  const outName = filename || (visits.length === 1
    ? `${visits[0].visit_code || 'audit'}-${visits[0].site_id || 'site'}.pdf`
    : 'sarmaudit-reports.pdf')
  doc.save(outName)
}

export async function exportVisitsPptx(visitsInput, filename) {
  const visits = Array.isArray(visitsInput) ? visitsInput : [visitsInput]
  if (!visits.length) throw new Error('No audit records available to export.')
  const evidenceMap = await loadEvidenceMap(visits)

  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.author = 'SarMAudit Operations'
  pptx.title = visits.length === 1 ? `Site Audit · ${visits[0].site_id}` : 'SarMAudit Operations Report'

  visits.forEach((visit) => {
    const answers = visit.answers || []
    const evidence = visit.evidence || []
    const passed = answers.filter((a) => a.result === 'pass').length
    const failed = answers.filter((a) => a.result === 'fail').length
    const naCount = answers.filter((a) => a.result === 'not_applicable').length

    // Cover / Summary Slide
    const cover = pptx.addSlide()
    cover.background = { color: 'F4F6F9' }
    cover.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 1.55, fill: { color: '142C4C' } })
    cover.addText('SARMAUDIT  ·  SITE AUDIT REPORT', {
      x: 0.6, y: 0.25, w: 10, h: 0.3, fontSize: 11, bold: true, color: '9BC0F2',
    })
    cover.addText(`${visit.site_id} — ${visit.bank || 'Site Inspection'}`, {
      x: 0.6, y: 0.58, w: 11.5, h: 0.55, fontSize: 24, bold: true, color: 'FFFFFF',
    })
    cover.addText(`${visit.visit_code}  ·  ${[visit.city, visit.state].filter(Boolean).join(', ')}`, {
      x: 0.6, y: 1.12, w: 11, h: 0.3, fontSize: 12, color: 'D2E2F7',
    })

    // Details box
    cover.addShape(pptx.ShapeType.roundRect, {
      x: 0.6, y: 1.85, w: 7.5, h: 3.1, fill: { color: 'FFFFFF' }, line: { color: 'DDE3EC', pt: 1 }, rectRadius: 0.1,
    })
    cover.addText([
      { text: 'Site & Visit Details\n', options: { bold: true, fontSize: 15, color: '1E2D42', breakLine: true } },
      { text: `Customer: ${visit.customer || '—'}\n`, options: { fontSize: 12, color: '4D5D73' } },
      { text: `Address: ${visit.address || '—'}\n`, options: { fontSize: 12, color: '4D5D73' } },
      { text: `Auditor: ${visit.auditor_name || '—'}\n`, options: { fontSize: 12, color: '4D5D73' } },
      { text: `Check-in: ${fmtDateTime(visit.check_in_at)}${visit.check_in_lat ? `  (${Number(visit.check_in_lat).toFixed(4)}, ${Number(visit.check_in_lng).toFixed(4)})` : ''}\n`, options: { fontSize: 12, color: '4D5D73' } },
      { text: `Check-out: ${fmtDateTime(visit.check_out_at)}${visit.check_out_lat ? `  (${Number(visit.check_out_lat).toFixed(4)}, ${Number(visit.check_out_lng).toFixed(4)})` : ''}\n`, options: { fontSize: 12, color: '4D5D73' } },
      { text: `Status: ${String(visit.visit_status || '').toUpperCase()}`, options: { bold: true, fontSize: 12, color: '2965CC' } },
    ], { x: 0.85, y: 2.05, w: 7.0, h: 2.75, valign: 'top' })

    // KPI tiles
    const kpis = [
      ['PASSED', String(passed), '1E825F', 'E7F6EF'],
      ['FAILED', String(failed), 'BE4438', 'FFECE9'],
      ['N / A', String(naCount), '4D5D73', 'EEF2F6'],
      ['PHOTOS', String(evidence.length), '2965CC', 'EAF1FD'],
    ]
    kpis.forEach(([label, val, fg, bg], i) => {
      const col = i % 2
      const row = Math.floor(i / 2)
      const kx = 8.4 + col * 2.25
      const ky = 1.85 + row * 1.6
      cover.addShape(pptx.ShapeType.roundRect, {
        x: kx, y: ky, w: 2.1, h: 1.45, fill: { color: bg }, line: { color: 'DDE3EC', pt: 1 }, rectRadius: 0.1,
      })
      cover.addText(val, { x: kx, y: ky + 0.25, w: 2.1, h: 0.6, align: 'center', fontSize: 28, bold: true, color: fg })
      cover.addText(label, { x: kx, y: ky + 0.9, w: 2.1, h: 0.3, align: 'center', fontSize: 11, bold: true, color: fg })
    })

    if (visit.incident_reported || visit.review_notes) {
      const noteText = [
        visit.incident_reported ? `Incident Reported: ${visit.incident_notes || 'Yes'}` : '',
        visit.review_notes ? `Reviewer Notes: ${visit.review_notes}` : '',
      ].filter(Boolean).join('   |   ')
      cover.addShape(pptx.ShapeType.roundRect, {
        x: 0.6, y: 5.2, w: 12.15, h: 1.5, fill: { color: 'FFF4E2' }, line: { color: 'EBC68E', pt: 1 }, rectRadius: 0.08,
      })
      cover.addText(noteText, { x: 0.85, y: 5.35, w: 11.6, h: 1.2, fontSize: 12, color: '75460B', valign: 'top' })
    }

    // Question & Evidence slides (2 questions per slide)
    for (let i = 0; i < answers.length; i += 2) {
      const slide = pptx.addSlide()
      slide.background = { color: 'F4F6F9' }
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.65, fill: { color: '142C4C' } })
      slide.addText(`${visit.site_id}  ·  ${visit.visit_code}  —  Checklist Questions ${i + 1}–${Math.min(i + 2, answers.length)} of ${answers.length}`, {
        x: 0.5, y: 0.14, w: 12.3, h: 0.36, fontSize: 13, bold: true, color: 'FFFFFF',
      })

      const pair = answers.slice(i, i + 2)
      pair.forEach((answer, colIdx) => {
        const cx = 0.5 + colIdx * 6.25
        const cy = 0.9
        const cw = 6.05
        const ch = 6.2

        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx, y: cy, w: cw, h: ch, fill: { color: 'FFFFFF' }, line: { color: 'DDE3EC', pt: 1 }, rectRadius: 0.1,
        })

        const badgeBg = answer.result === 'pass' ? 'E7F6EF' : answer.result === 'fail' ? 'FFECE9' : 'EEF2F6'
        const badgeFg = answer.result === 'pass' ? '1E825F' : answer.result === 'fail' ? 'BE4438' : '4D5D73'

        slide.addText(`#${i + colIdx + 1}  ·  ${String(answer.category || 'CHECKLIST').toUpperCase()}`, {
          x: cx + 0.25, y: cy + 0.2, w: 4.1, h: 0.28, fontSize: 10.5, bold: true, color: '6C7B8F',
        })
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx + cw - 1.45, y: cy + 0.16, w: 1.2, h: 0.34, fill: { color: badgeBg }, rectRadius: 0.12,
        })
        slide.addText(fmtResult(answer.result).toUpperCase(), {
          x: cx + cw - 1.45, y: cy + 0.16, w: 1.2, h: 0.34, align: 'center', fontSize: 10.5, bold: true, color: badgeFg,
        })

        slide.addText(answer.question_text || '', {
          x: cx + 0.25, y: cy + 0.58, w: cw - 0.5, h: 0.72, fontSize: 14, bold: true, color: '1E2D42', valign: 'top',
        })

        const detailLines = [
          `Response: ${fmtResult(answer.result)}${answer.answer_value ? ` (${answer.answer_value})` : ''}`,
          answer.notes ? `Notes: ${answer.notes}` : 'Notes: —',
        ].join('\n')
        slide.addText(detailLines, {
          x: cx + 0.25, y: cy + 1.32, w: cw - 0.5, h: 0.82, fontSize: 11.5, color: '4D5D73', valign: 'top',
        })

        const attached = evidence.filter((ev) => Number(ev.visit_answer_id) === Number(answer.id))
        const firstLoaded = attached.map((ev) => evidenceMap.get(Number(ev.id))).find(Boolean)
        if (firstLoaded) {
          const boxW = cw - 0.5
          const boxH = 3.65
          const fit = fitDimensions(firstLoaded.width, firstLoaded.height, boxW, boxH)
          const imgX = cx + 0.25 + (boxW - fit.w) / 2
          const imgY = cy + 2.28 + (boxH - fit.h) / 2
          slide.addImage({ data: firstLoaded.dataUrl, x: imgX, y: imgY, w: fit.w, h: fit.h })
        } else {
          slide.addShape(pptx.ShapeType.roundRect, {
            x: cx + 0.25, y: cy + 2.35, w: cw - 0.5, h: 3.45, fill: { color: 'F7F9FC' }, line: { color: 'E4EAF2', pt: 1 }, rectRadius: 0.08,
          })
          slide.addText('No photo evidence attached for this check', {
            x: cx + 0.25, y: cy + 3.85, w: cw - 0.5, h: 0.4, align: 'center', fontSize: 11.5, color: '8594A6',
          })
        }
      })
    }
  })

  const outName = filename || (visits.length === 1
    ? `${visits[0].visit_code || 'audit'}-${visits[0].site_id || 'site'}.pptx`
    : 'sarmaudit-reports.pptx')
  await pptx.writeFile({ fileName: outName })
}
