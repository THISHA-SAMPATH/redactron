# Training data quality report (generated)

Produced by `node benchmarks/training_data/quality.mjs`. Synthetic data only; see README for limitations.

## train (6000 records)

- Span problems: 0
- Unlabelled look-alikes (possible missing labels): 0
- DATE_OF_BIRTH entities the shipped keyword rules already find exactly: 809/1085 (75%)
- PASSWORD entities the shipped keyword rules already find exactly: 444/951 (47%)
- Shipped-rule hits on hard negatives: {}
- Templates: 60, uses min 9 / median 95 / max 177
- Distinct texts: 6000/6000
- Text length (chars): median 66, p95 120, max 178

Samples:

- `PERSON` "Comment by user: MOHAMMED VAN DER BERG signed for the parcel at reception." → PERSON="MOHAMMED VAN DER BERG"
- `PERSON` "<p>Ask Catalina whether the van is free on Sunday.</p>" → PERSON="Catalina"
- `PERSON` "SMS: Gideon Jaramillo has requested a copy of the report." → PERSON="Gideon Jaramillo"
- `ADDRESS` "SMS: We've moved! New place: Flat 3, Sunrise Residency, Copperfield Grove, Nagpur - 127170" → ADDRESS="Flat 3, Sunrise Residency, Copperfield Grove, Nagpur - 127170"
- `ADDRESS` "SMS: Can the courier leave it at 622, Green Park Extension, Nagpur, Maharashtra 720498?" → ADDRESS="622, Green Park Extension, Nagpur, Maharashtra 720498"
- `ADDRESS` "note: Forwarding details on file:\n795 Nettlefield Road, Mallow, Co. Cork, K71 P1D8" → ADDRESS="795 Nettlefield Road, Mallow, Co. Cork, K71 P1D8"
- `DATE_OF_BIRTH` "[chat] Birth date October 30th, 1970" → DATE_OF_BIRTH="October 30th, 1970"
- `DATE_OF_BIRTH` "2026-04-11T08:15:02Z support-bot: D.O.B 20th of December 1975" → DATE_OF_BIRTH="20th of December 1975"
- `DATE_OF_BIRTH` "<p>my birthday is 9 May 2008, so the birthday voucher applies</p>" → DATE_OF_BIRTH="9 May 2008"
- `PASSWORD` "Hi there,\n\nI reset it to cometmistral so we can both log in\n\nCheers" → PASSWORD="cometmistral"
- `PASSWORD` "Comment by user: I reset it to c0b@lt21 so we can both log in" → PASSWORD="c0b@lt21"
- `PASSWORD` "Hi there,\n\nUse p3bbl399 as the password for the shared drive.\n\nCheers" → PASSWORD="p3bbl399"
- `MULTI` "Account owner Pradeep Umarov, login password Vx2j7%&HKqTh." → PERSON="Pradeep Umarov", PASSWORD="Vx2j7%&HKqTh"
- `MULTI` "note: Name: Quentin Rasmussen\nPostal: 334 Tamarind Terrace, Galway, Co. Galway, B71 C1Z6\nDate of birth: 09/07/1979" → PERSON="Quentin Rasmussen", ADDRESS="334 Tamarind Terrace, Galway, Co. Galway, B71 C1Z6", DATE_OF_BIRTH="09/07/1979"
- `MULTI` "SMS: Account owner Ximena Vasquez, login password JPQgpoh#tby." → PERSON="Ximena Vasquez", PASSWORD="JPQgpoh#tby"
- `NEGATIVE` "<p>Your invoice dated March 22nd, 2021 is attached.</p>" → (none)
- `NEGATIVE` "2026-04-11T08:15:02Z support-bot: Flights to Windhoek are delayed this weekend." → (none)
- `NEGATIVE` "note: Version v9.20.1 fixes the login timeout." → (none)

One address per structure:

- IN_flat: "Flat 3, Sunrise Residency, Copperfield Grove, Nagpur - 127170"
- UK_comma: "340 Northgate Road, Salisbury EE6 2CY"
- UK_multiline: "951 Driftwood Parade\nBath\nXA1 1WS"
- IN_locality: "474, Saket Enclave, Mangaluru, Karnataka 283903"
- PARTIAL_street: "291 Riverside Place"
- IE_comma: "325 Vicarage Way, Navan, Co. Meath, U89 S7W0"
- US_apt: "789 Magnolia Parade, Apt 8, Tacoma, WA 95068"
- US_comma: "147 Underhill Close, Tacoma, WA 26748"
- SG_blk: "Blk 428 Serangoon Street 71, #23-9A, Singapore 716317"
- US_multiline: "950 Ashdown Parade\nTacoma, WA 68507"
- AU_unit: "14/357 Meadowbank Lane, Bunbury WA 4806"
- DE_comma: "Lindengasse 48, 71865 Lübeck"

## dev (1200 records)

- Span problems: 0
- Unlabelled look-alikes (possible missing labels): 0
- DATE_OF_BIRTH entities the shipped keyword rules already find exactly: 229/265 (86%)
- PASSWORD entities the shipped keyword rules already find exactly: 0/177 (0%)
- Shipped-rule hits on hard negatives: {}
- Templates: 23, uses min 3 / median 46 / max 98
- Distinct texts: 1200/1200
- Text length (chars): median 75, p95 106, max 128

Samples:

- `PERSON` "Hello,\nDriver assigned: NIKHIL BIANCHI\nThanks in advance" → PERSON="NIKHIL BIANCHI"
- `PERSON` "<div class=\"msg\">Lovely to meet you, Darius!</div>" → PERSON="Darius"
- `PERSON` "Hello,\nParcel addressed to Saanvi Ramaswamy was returned.\nThanks in advance" → PERSON="Saanvi Ramaswamy"
- `ADDRESS` "Shipping to:\nPO Box 9860, Raleigh, NC 79932 (sent from mobile)" → ADDRESS="PO Box 9860, Raleigh, NC 79932"
- `ADDRESS` "Hello,\nCollect the documents from PO Box 3039, Madison, WI 70059 after 5.\nThanks in advance" → ADDRESS="PO Box 3039, Madison, WI 70059"
- `ADDRESS` "<div class=\"msg\">Invoice to be posted to 996 Coral Parade, Fredericton, NB H7J 4L4.</div>" → ADDRESS="996 Coral Parade, Fredericton, NB H7J 4L4"
- `DATE_OF_BIRTH` "Applicant DOB February 23rd, 2006 (sent from mobile)" → DATE_OF_BIRTH="February 23rd, 2006"
- `DATE_OF_BIRTH` "<div class=\"msg\">born 3 Mar 1981, according to the passport copy</div>" → DATE_OF_BIRTH="3 Mar 1981"
- `PASSWORD` "Network: Lantern-5G, key Thunder%275 (sent from mobile)" → PASSWORD="Thunder%275"
- `PASSWORD` "Network: Lantern-5G, key granitethunder (sent from mobile)" → PASSWORD="granitethunder"
- `MULTI` "<div class=\"msg\">Send Saanvi Mahlangu's parcel to PO Box 3036, Duluth, MN 89158.</div>" → PERSON="Saanvi Mahlangu", ADDRESS="PO Box 3036, Duluth, MN 89158"
- `MULTI` "<div class=\"msg\">Yuki Dimitriou | pw gl@ci3r16 | dob 29th of November 1956</div>" → PERSON="Yuki Dimitriou", PASSWORD="gl@ci3r16", DATE_OF_BIRTH="29th of November 1956"
- `MULTI` "Cormac Chowdhury | pw jK*!ci4tMx3XuhKR | dob 11/16/1946 (sent from mobile)" → PERSON="Cormac Chowdhury", PASSWORD="jK*!ci4tMx3XuhKR", DATE_OF_BIRTH="11/16/1946"
- `NEGATIVE` "Weather in Ljubljana: light rain. (sent from mobile)" → (none)
- `NEGATIVE` "Bracken Crescent market reopens on 04.05.2024. (sent from mobile)" → (none)
- `NEGATIVE` "<div class=\"msg\">Appointment confirmed for 07/19/2023 at 10:30.</div>" → (none)

One address per structure:

- US_pobox: "PO Box 9860, Raleigh, NC 79932"
- CA_comma: "654 Coral Boulevard, Fredericton, NB U2H 6K2"
- IN_multiline: "23, Greenacre Place\nSector 14\nNashik 310278"
- PARTIAL_street_city: "485 Greenacre Grove, Inverness"

## gval (1200 records)

- Span problems: 0
- Unlabelled look-alikes (possible missing labels): 0
- DATE_OF_BIRTH entities the shipped keyword rules already find exactly: 201/262 (77%)
- PASSWORD entities the shipped keyword rules already find exactly: 0/188 (0%)
- Shipped-rule hits on hard negatives: {}
- Templates: 23, uses min 3 / median 46 / max 96
- Distinct texts: 1200/1200
- Text length (chars): median 73, p95 126, max 159

Samples:

- `PERSON` "| Please route the complaint to Fiona E. Nguyen in billing. |" → PERSON="Fiona E. Nguyen"
- `PERSON` "Voicemail transcript: Booked under the name Joaquin S. Nguyen." → PERSON="Joaquin S. Nguyen"
- `PERSON` "Re: your request\n\nNext of kin: Deepika O'Brien\n\nKind regards" → PERSON="Deepika O'Brien"
- `ADDRESS` "Re: your request\n\nMail the cheque to\n2 Juniper Avenue\nCairns QLD 7900\n\nKind regards" → ADDRESS="2 Juniper Avenue\nCairns QLD 7900"
- `ADDRESS` "| Venue, 34 Chestnut Place Suite 17 Tucson AZ 77357 |" → ADDRESS="34 Chestnut Place Suite 17 Tucson AZ 77357"
- `ADDRESS` "| Mail the cheque to\n447 Primrose Crescent\nLetterkenny\nCo. Donegal\nL08 U9X0 |" → ADDRESS="447 Primrose Crescent\nLetterkenny\nCo. Donegal\nL08 U9X0"
- `DATE_OF_BIRTH` "Re: your request\n\nbirth registered 19 Apr 1942\n\nKind regards" → DATE_OF_BIRTH="19 Apr 1942"
- `DATE_OF_BIRTH` "| My son was born on 19/07/2002. |" → DATE_OF_BIRTH="19/07/2002"
- `PASSWORD` "Re: your request\n\nsecret word for the locker: Kingfisher?80\n\nKind regards" → PASSWORD="Kingfisher?80"
- `PASSWORD` "Voicemail transcript: secret word for the locker: MP9C4aMBarqs*8" → PASSWORD="MP9C4aMBarqs*8"
- `MULTI` "Voicemail transcript: Guardian ZAINAB Ó FAOLÁIN\nResidence 840 Juniper Avenue\nMackay QLD 2542\nChild DOB 10 Apr 1957" → PERSON="ZAINAB Ó FAOLÁIN", ADDRESS="840 Juniper Avenue\nMackay QLD 2542", DATE_OF_BIRTH="10 Apr 1957"
- `MULTI` "Re: your request\n\nGuardian ZAINAB O'BRIEN\nResidence 888 Seaview Crescent\nLetterkenny\nCo. Donegal\nJ53 T7B3\nChild DOB 12th of December 1987\n\nKind regards" → PERSON="ZAINAB O'BRIEN", ADDRESS="888 Seaview Crescent\nLetterkenny\nCo. Donegal\nJ53 T7B3", DATE_OF_BIRTH="12th of December 1987"
- `MULTI` "| Zainab Jovanovic, wifi Maple+36, flat at 469 Jacaranda Avenue\nMackay QLD 3739 |" → PERSON="Zainab Jovanovic", PASSWORD="Maple+36", ADDRESS="469 Jacaranda Avenue\nMackay QLD 3739"
- `NEGATIVE` "| Shipment XZ-2432-S left the Bergen depot on 21 Jan 2025. |" → (none)
- `NEGATIVE` "| Release v4.5.1 is scheduled for 17.03.2027. |" → (none)
- `NEGATIVE` "Voicemail transcript: Policy renewal due 16 Feb 2021." → (none)

One address per structure:

- AU_multiline: "2 Juniper Avenue\nCairns QLD 7900"
- IE_multiline: "930 Primrose Place\nLetterkenny\nCo. Donegal\nN88 J7R3"
- US_suite_nocomma: "828 Clover Row Suite 38 Mobile AL 36639"
- UK_flat_house: "Flat 22, Riverbend House, 404 Rosemount Avenue, Hereford R65 4EM"

