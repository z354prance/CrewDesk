'use strict';
// The CARE rubrics a department starts with (Call, Email, Chat, ATSR tickets and Website builds), as the crew wrote them. A department's leads edit their own copy
// in the app (CARE rubric); this file is only the starting point. levels: the names of scores 0 to 3. items: one list of
// descriptors per level, per letter. tips: shown at the top of the readable rubric.
module.exports = {
 "call": {
  "levels": [
   "Not at all",
   "Transactional",
   "Personable",
   "Memorable"
  ],
  "tips": [
   "Read previous account notes to ensure you can help the client to the best of your ability",
   "Validate the client account",
   "Leave detailed notes of your call",
   "Make the client feel heard & valued! Get the client’s name and mention it a few times!"
  ],
  "letters": [
   {
    "key": "c",
    "name": "Care about helping the client",
    "question": "Would the client say that you genuinely did your best to help them?",
    "items": [
     [
      "No greeting or introduction of the company, department, or self.",
      "Shows no attempt to identify or acknowledge the client’s reason for calling.",
      "Tone is impatient, dismissive, or uninterested.",
      "Gives the impression the client is an interruption rather than the priority.",
      "No effort to clarify or confirm understanding of the client’s needs."
     ],
     [
      "Provides a basic greeting but missing one or more key elements: company name, rep name, offer of help, or request for the client’s name.",
      "Tone is polite but flat or mechanical, with little warmth or engagement.",
      "Acknowledges the issue without expressing understanding or empathy.",
      "Responses are limited to what’s directly asked, without exploring further context or underlying needs.",
      "Misses verbal cues (e.g., urgency, frustration, confusion) in the client’s tone or words."
     ],
     [
      "Complete greeting: states company name, rep name, offers help, and asks for the client’s name.",
      "Tone is friendly, respectful, and attentive.",
      "Matches the client’s emotional tone appropriately (calm, upbeat, reassuring as needed).",
      "Validates & is empathetic to the client’s concern (“I understand why that’s frustrating”) and confirms understanding before proceeding.",
      "Identifies the client’s main need and addresses it effectively.",
      "Makes the client feel heard and valued without the interaction feeling rushed."
     ],
     [
      "Complete, confident greeting that immediately establishes rapport: company name, rep name, warm offer of help, and request for the client’s name.",
      "Conversational yet professional tone that feels like speaking to a trusted helper or friend.",
      "Proactively listens for and responds to emotional cues, adapting language and pacing to the client’s mood.",
      "Shows ownership by restating the issue in their own words, confirming details, and committing to a solution.",
      "Uses validating & empathetic language to acknowledge the client’s situation (“I can see how important this is to you”), while also providing reassurance and next steps.",
      "Goes beyond resolving the stated issue by anticipating related needs or questions.",
      "Leaves the client with confidence that they were genuinely cared for and prioritized."
     ]
    ]
   },
   {
    "key": "a",
    "name": "Addressed the reason for calling",
    "question": "Did we resolve the reason you contacted us?",
    "items": [
     [
      "Makes no attempt to answer the client’s questions or address their stated reason for calling.",
      "Gives dismissive or unhelpful responses such as, “We can’t help with that, good luck,” without offering any next steps or alternatives.",
      "Ends the call without confirming the client has what they need.",
      "Did not try to answer the question, “don’t know, don’t care” tone.",
      "Telling the client to reach out to someone else, “Contact godaddy, I can’t help. bye”"
     ],
     [
      "Attempts to address the issue but misses key elements of the client’s request or skips important steps.",
      "Uses technical jargon without explanation, leaving the client confused.",
      "Answers some, but not all, of the client’s questions.",
      "Does not confirm understanding of the client’s issue before responding.",
      "Does not explain timelines, costs, or relevant details when applicable.",
      "No offer of additional resources or follow-up."
     ],
     [
      "Fully understands and restates the client’s request before addressing it.",
      "Provides clear, technical jargon-free explanations that the client can follow.",
      "Answers all of the client’s questions, including timelines, pricing, and relevant details when applicable.",
      "Exhausts all available troubleshooting steps before escalating or ending the call.",
      "Confirms with the client that the provided information resolves their concern."
     ],
     [
      "Demonstrates complete ownership of the issue from start to finish.",
      "Clearly explains the solution using simple, easy-to-understand language, avoiding unexplained jargon.",
      "Provides all relevant information including timelines, costs, and outcomes, while ensuring the client understands each step.",
      "Exhausts all available troubleshooting steps and explains what was done along the way.",
      "Proactively offers reasonable alternatives, not just “hire us” — including DIY options, additional services, or external resources if relevant.",
      "Speaks to the benefits and value of hiring us when appropriate, positioning solutions in the client’s best interest.",
      "Offers a callback or follow-up to ensure resolution if further assistance is needed.",
      "Leaves the client with a clear resolution path and confidence in next steps."
     ]
    ]
   },
   {
    "key": "r",
    "name": "Responded proactively",
    "question": "Did we help prepare you and your business for the future?",
    "items": [
     [
      "Makes no effort to anticipate the client’s future needs or potential issues.",
      "No account review done to determine upcoming renewals, invoices, or expirations.",
      "Ends the call without addressing anything beyond the client’s immediate request.",
      "Leaves the client uninformed about possible next steps or obstacles they may face soon."
     ],
     [
      "Mentions an upcoming need or renewal but does so without context or connection to the client’s current concern.",
      "Provides brief or vague warnings (“That’s renewing soon”) without explaining what it means or why it matters.",
      "Leaves out relevant details such as timelines, pricing, or the impact of inaction.",
      "Misses opportunities to prepare the client for related future needs."
     ],
     [
      "Identifies upcoming needs or events relevant to the client’s account (renewals, expiration, next steps).",
      "Provides the correct information with context, connecting it to the client’s current situation.",
      "Speaks to the immediate future needs of the client, ensuring they understand what’s next and why it matters.",
      "Shares relevant details such as timelines, pricing, and available services when applicable.",
      "Provides supporting resources (links, instructions, documentation) to help the client take action when ready."
     ],
     [
      "Anticipates both immediate and near-future needs, ensuring the client is prepared and confident about what comes next.",
      "Clearly explains upcoming events, deadlines, or renewals with relevant timelines, pricing, and possible outcomes.",
      "Suggests relevant services or solutions that add value, positioning them as helpful tools rather than sales pushes.",
      "Frames information in a way that prevents future problems or obstacles, aligning with the “one contact resolution” goal.",
      "Provides all relevant resources (links, documentation, next steps) without overwhelming the client, prioritizing clarity and actionability.",
      "Leaves the client feeling informed, supported, and ready for what’s ahead.",
      "Sends follow up email to recap the conversation to ensure the client has access to the information discussed at all times."
     ]
    ]
   },
   {
    "key": "e",
    "name": "Everything else",
    "question": "Was the call handled correctly from start to finish, following all required processes and best practices?",
    "items": [
     [
      "Hold time exceeded 5 minutes.",
      "Account verification was not completed or was done incorrectly.",
      "Required processes or policies were ignored or skipped.",
      "No account review performed; missed opportunities to identify important account activity or needs.",
      "No notes put in the client account",
      "No attempt to retain the client when appropriate.",
      "Incorrect escalation process used, or escalations done without proper justification.",
      "Follow-up steps for tickets, callbacks, or escalations were not completed.",
      "Fully disclosure not given if it is an outbound call."
     ],
     [
      "Account verification completed but with errors or missing required elements.",
      "Processes mostly followed but with noticeable gaps (e.g., incomplete account review, skipped steps).",
      "Notes contain some relevant information but are vague, missing key details, or unclear to another rep. Domain not listed in the notes, note not pinned if a ticket was created.",
      "Some effort to retain the client but without offering all available options or resources.",
      "Escalation performed but not fully documented or missing required steps.",
      "Follow-up steps were partially completed or delayed.",
      "Hold time within limit but with poor communication (no updates or apologies given)"
     ],
     [
      "Account verification completed accurately and fully.",
      "All required processes and steps followed correctly from start to finish.",
      "Thorough account review performed, noting relevant activity, potential concerns, and opportunities.",
      "Clear, complete, and detailed call notes that include all necessary context for another rep to pick up seamlessly. Domain is listed in the account",
      "Hosting & Email upgrade consultative conversations taking place when applicable",
      "Appropriate effort to retain the client, offering relevant solutions or alternatives.",
      "Escalation process followed correctly with complete documentation.",
      "All follow-up steps for tickets, callbacks, or escalations were completed promptly.",
      "Hold time kept under 5 minutes, with clear communication if a brief wait was needed."
     ],
     [
      "Account verification handled flawlessly with confidence and efficiency.",
      "Follows all processes correctly while also anticipating needs beyond the minimum requirements.",
      "Conducts a thorough account review, identifying proactive opportunities (renewals, risk mitigation) and taking appropriate action.",
      "Call notes are exceptionally detailed, organized, and professional. Providing a clear, complete record that supports future interactions. Domain is listed in the account",
      "Strong effort to retain the client, presenting multiple relevant solutions in a way that emphasizes value.",
      "Escalations, when needed, are handled perfectly: proper method, full documentation, and smooth transition for the next touchpoint.",
      "Ensures all follow-up steps are completed and confirms with the client when applicable.",
      "Hold time kept minimal, well under 5 minutes, with proactive communication, updates, and reassurance during any wait."
     ]
    ]
   }
  ]
 },
 "email": {
  "levels": [
   "Not at all",
   "Almost",
   "Yes",
   "Definitely"
  ],
  "tips": [],
  "letters": [
   {
    "key": "c",
    "name": "Care about helping the client",
    "question": "Would the client say that you genuinely did your best to help them?",
    "items": [
     [
      "Impersonal and brief, like a text or auto-reply",
      "No greeting or closing causing response to feel abrupt",
      "No effort to connect with client or express desire to help",
      "Formatting: Response presented as a single, unbroken block of text",
      "Missing or incorrect signature"
     ],
     [
      "Response was polite but lacked warmth or engagement.",
      "Missed emotional cues in the client’s message (e.g., confusion, frustration, urgency).",
      "Email felt transactional or robotic—did not reflect genuine concern or effort to connect.",
      "Failed to acknowledge the client’s issue with empathy or understanding.",
      "Did not mirror the client’s tone or directly respond to their key points.",
      "Formatting: Hard to read. Ex. a single, unbroken paragraph",
      "Inconsistent or incorrect use of punctuation.",
      "Overuse or careless use of formatting elements (bold, italics, underline, highlighting).",
      "Signature and font were not aligned with company standards.",
      "Failed to use appropriate links or included incorrect ones."
     ],
     [
      "Friendly and respectful word choice",
      "Matches the client's tone or “mood”",
      "Demonstrates empathy when appropriate",
      "Shows understanding of the client’s reason for reaching out",
      "Formatting: Clear, easy-to-read layout with well-spaced paragraphs",
      "Good punctuation and email flow",
      "Signature and fonts match company standards",
      "Links work properly and lead to the correct destination"
     ],
     [
      "Dug deeper, empathetic tone to writing, like a friend writing to another friend who was reaching out for help. Picked up on key words or phrases that client emailed to us, and made stronger effort to turn it into a stronger interaction.",
      "Formatting: Content was clear, educational, and easy to understand.",
      "Used bold or italic to highlight important topics or steps",
      "Links and resources are placed in the most logical areas and add value"
     ]
    ]
   },
   {
    "key": "a",
    "name": "Addressed the reason for emailing",
    "question": "Did we resolve the reason you contacted us?",
    "items": [
     [
      "No answer or wrong answer was provided",
      "No attempt to understand the issue or clarify their request",
      "Pointing the finger or expressing negatives rather than attempting to solve the issue"
     ],
     [
      "Client questions were ignored, answered incompletely, or answered with guesses.",
      "Failed to follow through on something the client needed or that we previously offered.",
      "Relied solely on links without providing explanations or context. Links should be used to support an answer, not replace it—especially when clarification is needed.",
      "Missed questions in the email thread, possibly due to not reviewing it fully."
     ],
     [
      "Fully understood the client’s questions and responded to each one clearly and completely.",
      "Included all relevant details such as timelines, or cost",
      "Provided the most effective and appropriate solution based on the client’s needs.",
      "Demonstrated thorough knowledge of the topic and the client’s situation."
     ],
     [
      "Provided information for all reasonable alternatives to solving their problem (not just “here’s how to hire us”) Offered a call back if further assistance is needed, generally went above an beyond to provide client with needed information.",
      "Broke down the issue efficiently to better educate the client so they fully understood the issue & solution",
      "Owned the issue and solution from beginning to end, followed-through"
     ]
    ]
   },
   {
    "key": "r",
    "name": "Responded proactively",
    "question": "Did we help prepare you and your business for the future?",
    "items": [
     [
      "No proactive effort was made to help the client beyond their immediate question.",
      "Critical information was completely omitted—client was left without next steps, timelines, or awareness of upcoming deadlines or renewals.",
      "No attempt to educate the client on future requirements, responsibilities, or available support.",
      "Did not offer helpful services or guidance that could prevent confusion or future outreach.",
      "Client was not set up for success and may need to follow up again due to the lack of foresight or planning in the response."
     ],
     [
      "Left out important information or missed a chance to prepare the client for upcoming renewals or deadlines.",
      "Provided a vague or out-of-place warning (e.g., a one-liner with no context or connection to the client’s question).",
      "Missed the opportunity to educate the client on important next steps or timelines.",
      "Did not ask clarifying questions or guide the client toward future success."
     ],
     [
      "Anticipated the client’s upcoming needs and clearly explained what to expect next.",
      "Provided helpful context, including timelines and relevant links when applicable.",
      "Shared information that could prevent future confusion or reduce the need for follow-up.",
      "Proactively supported the client’s next steps and set them up for success."
     ],
     [
      "Called out to client to address issues and sent follow-up email to sandwich the client experience",
      "Identified and recommended a helpful solution or service, showing expertise.",
      "Gave clear, actionable next steps without overwhelming the client.",
      "Supported our “one contact resolution” goal by outlining what to expect now and in the near future.",
      "Offered additional, relevant information to help the client avoid future issues.",
      "Suggested value-added services/packages we provide, enhancing the overall client experience"
     ]
    ]
   },
   {
    "key": "e",
    "name": "Everything else",
    "question": "",
    "items": [
     [
      "No account review was done, missed crucial details/updates that needed to be addressed.",
      "Failed to note the interaction",
      "Added wrong or unnecessary services/packages",
      "No greeting",
      "No personality, feels like a chat",
      "No mention of their issue or solution",
      "Wrong/Incorrect Signature",
      "No effort to retain customer, if trying to move domains/products out."
     ],
     [
      "Failed to note important details from the interaction",
      "Did not keep account details secure.",
      "Failed to cancel or add any necessary services, domains, or packages."
     ],
     [
      "Follow through on all interdepartmental commitments that were made & follow up with customer if needed.",
      "Domain listed in account notes.",
      "Ensured client was verified.",
      "Email flow followed (Summary, Proposed Solution & Next Steps)",
      "If it is an ongoing issue or something that we need to be aware of in the account, make sure you notate the account",
      "Effort to retain customer, if trying to move domains/products out.",
      "Hosting & Email upgrade consultative conversations taking place when applicable"
     ],
     [
      "Follow through on all interdepartmental commitments was made & follow up with customer if needed.",
      "Account review process helped future issues for client.",
      "Domain listed in account notes.",
      "Client was verified",
      "Going above & beyond in email flow - just knocked it outta the park with empathy & personal human touch",
      "Noted important information (possibly pinned) so next CSR has all needed information available for the best possible continuation of service."
     ]
    ]
   }
  ]
 },
 "chat": {
  "levels": [
   "Not at all",
   "Almost",
   "Yes",
   "Definitely"
  ],
  "tips": [
   "Not at all means not good, Almost is transactional, Yes is personable and hit all the points, Definitely is memorable and left a really positive impression.",
   "Were we rude (0), transactional (1), personable (2) or full effort (3)?"
  ],
  "letters": [
   {
    "key": "c",
    "name": "Care about helping the client",
    "question": "Did we resolve the reason you contacted us?",
    "items": [
     [
      "No attempt to greet the client, and did not introduce themselves."
     ],
     [
      "Polite, but no real energy put into making the client feel heard. Didn’t pick up on key words or phrases in the client’s text (confused? frustrated? urgent? escalated?).",
      "Didn’t start the chat with a friendly welcome, who they are, and asking how we can help or restating the client’s question so they know we understand what they need help with."
     ],
     [
      "Friendly tone in the choice of words, respectful. The tone matches the client’s mood. Understands the client’s needs and reasons for reaching out.",
      "Started the chat with a friendly welcome, who you are, and asking how we can help or restating the client’s question so they know we understand what they need help with."
     ],
     [
      "Dug deeper, with an empathetic tone, like a friend writing to another friend who reached out for help. Picked up on key words or phrases the client wrote and made a stronger effort to turn it into a stronger interaction.",
      "Started the chat with a friendly welcome, who they are, and asking how we can help or restating the client’s question so they know we understand what they need help with."
     ]
    ]
   },
   {
    "key": "a",
    "name": "Addressed the reason for chatting",
    "question": "Did we resolve the reason you contacted us?",
    "items": [
     [
      "Did not try to answer the client’s questions (“don’t know, don’t care”). Simply saying “Contact GoDaddy, good luck, bye” doesn’t show any attempt to help the client."
     ],
     [
      "Gave links as answers instead of explanations, or missed some questions (links should be added for more context when they apply)."
     ],
     [
      "Full understanding of what’s being asked; complete answers to all questions, with links, timelines, pricing and so on."
     ],
     [
      "Gave information on all reasonable ways to solve their problem (not just “here’s how to hire us”).",
      "Offered a call back if they need more help; generally went above and beyond to give the client the information they need.",
      "Also spoke to the benefit and value of hiring us and using our services."
     ]
    ]
   },
   {
    "key": "r",
    "name": "Responded proactively",
    "question": "Did we help prepare you and your business for the future?",
    "items": [
     [
      "No attempt to think ahead for the client; ignored what may be needed next, a significant upcoming renewal or an already past-due product."
     ],
     [
      "Left out information, missed the chance to warn the client of upcoming renewals, or gave a one-line warning with no explanation or connection to the client’s questions (wedged in, no context)."
     ],
     [
      "Good context and information on what the client should expect next; spoke to the client’s immediate future needs. Gave links, timelines and pricing for services. Solved the issue the client came to chat about."
     ],
     [
      "Gave clear next steps without overwhelming the client. In line with our “one contact resolution” goal: the client knows what to expect now and in the near future, with extra information to avoid obstacles.",
      "Suggested helpful services we offer, which adds value."
     ]
    ]
   },
   {
    "key": "e",
    "name": "Everything else",
    "question": "",
    "items": [
     [
      "No notes made on the account; the account review missed crucial details or updates that needed to be addressed.",
      "No account validation done, or done incorrectly.",
      "The domain is not in the account notes."
     ],
     [
      "Incomplete account review; pending things in the account not addressed (for example, expired products).",
      "Took longer than 30 seconds to 1 minute to respond to the customer, and didn’t check in with the customer when waits were longer."
     ],
     [
      "Followed through on all interdepartmental commitments made, and followed up with the customer if needed.",
      "Responded to the customer within 30 seconds to 1 minute, and checked in if they needed more time. The customer should never wait more than 5 minutes.",
      "Validated the account properly using our process.",
      "Left the chat ID and domain name in the account notes. If there isn’t a chat ID, ask your lead for it.",
      "Hosting and email upgrade conversations took place when they applied."
     ],
     [
      "Followed through on all interdepartmental commitments made, and followed up with the customer if needed.",
      "The account review helped head off future issues for the client.",
      "Responded to the customer in under 30 seconds to 1 minute, and checked in if they needed more time.",
      "Validated the account properly using our process."
     ]
    ]
   }
  ]
 },
 "atsr": {
  "levels": [
   "Not at all",
   "Needs improvement",
   "Acceptable",
   "Excellent"
  ],
  "tips": [],
  "letters": [
   {
    "key": "c",
    "name": "Communication",
    "question": "How clearly and effectively the technician communicates with the requester.",
    "items": [
     [
      "Poor or unprofessional communication.",
      "No meaningful updates or explanations.",
      "Contributes to user confusion or frustration."
     ],
     [
      "Responses are vague, overly technical or incomplete.",
      "Little to no explanation of what was done or why.",
      "The user likely needs clarification."
     ],
     [
      "Communication is polite and understandable.",
      "Some explanation given, but it could be clearer or more complete.",
      "Next steps or confirmation of the resolution may be brief."
     ],
     [
      "Clear, professional and friendly tone.",
      "Explains next steps and expectations.",
      "When it applies, clearly explains what the issue was in plain language.",
      "Confirms the resolution and asks if further help is needed, when it applies."
     ]
    ]
   },
   {
    "key": "a",
    "name": "Accuracy",
    "question": "How correct and effective the technical solution is.",
    "items": [
     [
      "Incorrect solution.",
      "Introduces new issues or fails to address the problem."
     ],
     [
      "Partial resolution or a workaround.",
      "The ticket needs reopening or more work because of technical gaps."
     ],
     [
      "Issue resolved, but needed a minor correction or clarification.",
      "The solution works, but the execution could be cleaner."
     ],
     [
      "Correct diagnosis and resolution.",
      "The fix fully resolves the issue.",
      "No rework or follow-up needed.",
      "The technical steps taken are accurate and appropriate."
     ]
    ]
   },
   {
    "key": "r",
    "name": "Resolution & ticket completion",
    "question": "How well the ticket is handled from start to close.",
    "items": [
     [
      "Missed SLA without explanation.",
      "The ticket is incomplete, closed improperly, or lacks documentation when it applies."
     ],
     [
      "Close to or over SLA without strong justification.",
      "Ticket completion is inconsistent or missing key details."
     ],
     [
      "Resolved within SLA.",
      "The ticket is mostly complete, with minor details missing.",
      "The resolution is documented, but could be clearer."
     ],
     [
      "Resolved within SLA, or justified if it went over.",
      "Proper troubleshooting steps followed.",
      "The ticket is completed correctly (status, fields, notes, resolution).",
      "Escalation used appropriately when needed."
     ]
    ]
   },
   {
    "key": "e",
    "name": "Everything else",
    "question": "How well the technician completes all required closing actions.",
    "items": [
     [
      "No meaningful notes left in the account.",
      "Ticket left in an incomplete or messy state.",
      "The required next steps were not communicated to the rep.",
      "Notes were hard to understand and caused more confusion for the rep.",
      "Did not unpin ticket notes."
     ],
     [
      "Notes are minimal, vague or missing important context.",
      "Ticket cleanup is inconsistent.",
      "Next steps are unclear or assumed."
     ],
     [
      "Notes are there, but could be more detailed or clearer.",
      "Minor cleanup issues (for example, pinned notes left behind).",
      "Next steps communicated, but could be clearer."
     ],
     [
      "Clear and complete notes left in the account.",
      "Ticket notes are unpinned or unflagged when the work is complete.",
      "The ticket is fully and correctly closed (all required fields).",
      "Next steps are clearly communicated to the rep when it applies.",
      "No follow-up needed because of missing information."
     ]
    ]
   }
  ]
 },
 "website": {
  "levels": [
   "Not at all",
   "Needs improvement",
   "Acceptable",
   "Excellent"
  ],
  "tips": [
   "Check the site against the client’s original questionnaire before scoring."
  ],
  "letters": [
   {
    "key": "c",
    "name": "Connect",
    "question": "Does the site show we understood the client’s goals and preferences?",
    "items": [
     [],
     [],
     [],
     [
      "Understanding of client goals: the site reflects a clear understanding of the client’s vision and business, with personalization based on the goals in their questionnaire.",
      "Client preferences addressed: clarification was sought before building the site. If the questionnaire left vague answers, we reached out for more details or approval. If the password was changed, we called to ask to reset it."
     ]
    ]
   },
   {
    "key": "a",
    "name": "Answer",
    "question": "Were all of the client’s requests fulfilled?",
    "items": [
     [],
     [],
     [],
     [
      "All client requests fulfilled: checked the original questionnaire and made sure all questions and special requests were addressed (no missing text, images or other media that were requested)."
     ]
    ]
   },
   {
    "key": "r",
    "name": "Respond",
    "question": "Did we keep the client up to date and follow up?",
    "items": [
     [],
     [],
     [],
     [
      "Quick response times: we let the client know the website was complete within 30 minutes of the build.",
      "Follow up: any additional requests that needed a follow-up or another email were done."
     ]
    ]
   },
   {
    "key": "e",
    "name": "Everything else",
    "question": "Does the site work, look right and read well?",
    "items": [
     [],
     [],
     [],
     [
      "Site functionality: all elements work correctly (links, forms, buttons and so on). Social icons are fine without links if none were provided.",
      "Aesthetic and visual appeal: the site looks polished and professional, and the fonts, colors and images match the client’s branding and style preferences.",
      "Error-checking: no spelling, grammar or formatting issues."
     ]
    ]
   }
  ]
 }
};
