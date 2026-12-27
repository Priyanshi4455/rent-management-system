# RentMate — Home Rent Management System

A clean, modern, mobile-friendly Rent & Electricity (Bijli) Management web app for residential properties. All data is stored locally in the browser using `LocalStorage` — no backend, login, or build step required.

## Quick Start

Open [`index.html`](index.html) directly in any modern browser (or deploy the folder to any static host such as Vercel, Netlify, or GitHub Pages).

## Features

- **Room & Tenant Management**: Add, edit, and delete rooms with floor labels, customizable monthly base rent (₹), and tenant details (name, WhatsApp phone number, move-in date, address). Easily clear tenant fields to mark a room vacant.
- **Tenant Complete Record & Statement**: Click any tenant name or **Record / View Record** to see how long they have stayed, total billed, total paid, total pending, a month-by-month ledger (with Room Rent & Electricity split status), inline payment actions, WhatsApp lifetime summary, CSV export, and printable PDF statement.
- **Electricity (Bijli) Auto-Calculation**: Global electricity rate setting (default ₹7/unit). Entering Previous & Current meter readings auto-calculates Units Consumed, Electricity Bill, and Total Payable Amount.
- **Auto-Fill Previous Reading**: When creating a new month's bill for a room, the Previous Reading is automatically pre-filled from the room's last saved Current Reading.
- **Monthly Tracking & Split Payment Status**: Filter by Month/Year, status (`All`, `Unpaid`, `Partial`, `Paid`, `No Reading`, `Vacant`), or search by room/tenant. Mark **Room Rent** and **Electricity (Light) Bill** separately as Paid/Unpaid — each with its own Payment Mode (`UPI` / `Cash`) and Payment Date — so partial payments are tracked accurately in totals, WhatsApp messages, and receipts.
- **Dashboard Summary**: Live cards for Total Expected Rent, Total Collected, Total Pending, Rooms Occupied, and a monthly collection progress bar.
- **WhatsApp Bill Sharing**: One-click WhatsApp share (`https://wa.me/91<phone>?text=...`) with polite pre-formatted messages in **Hinglish**, **English**, or **Hindi**.
- **Printable Receipt / PDF**: Dedicated receipt preview modal with clean `@media print` styling for saving as PDF or printing.
- **Installable Phone App (PWA)**: Works offline with a Service Worker and custom app icons (`manifest.json`, `sw.js`, `icons/`). Host it on any free HTTPS static host (Vercel, Netlify, or GitHub Pages) to install it directly on Android Chrome or iPhone Safari home screen.
- **Backup & Restore**: Export full JSON backups, export spreadsheet-ready CSV reports (Excel/Google Sheets friendly), import JSON backups, and safely reset or load sample data.
