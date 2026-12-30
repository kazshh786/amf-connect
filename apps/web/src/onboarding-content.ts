import type { Role } from '@amf/contracts';

export type TutorialTarget =
  'page' | 'navigation' | 'workspace' | 'calendar' | 'help' | 'refresh' | 'profile';

export interface TutorialStep {
  id: string;
  title: string;
  body: string;
  view: string;
  target?: TutorialTarget;
  checklist?: string[];
  tip?: string;
}

export interface TutorialGuide {
  id: string;
  role: Role;
  title: string;
  description: string;
  category: string;
  minutes: number;
  keywords: string[];
  steps: TutorialStep[];
}

export const TUTORIAL_VERSION = 1;

export const ROLE_TUTORIAL_INTRO: Record<Role, { title: string; description: string }> = {
  admin: {
    title: 'Run a calmer Sunday',
    description:
      'Learn how to prepare the programme, keep every class staffed and manage the Madrassa from one place.',
  },
  teacher: {
    title: 'Ready for your next Sunday',
    description:
      'Find your duties, prepare lessons, record attendance and leave a clear handover for the next teacher.',
  },
  parent: {
    title: 'Your family’s Madrassa, connected',
    description:
      'Keep up with Sunday plans, your children’s learning, important updates and family fees.',
  },
};

type StepInput = Omit<TutorialStep, 'id'>;
const step = (
  title: string,
  body: string,
  view: string,
  extra: Pick<TutorialStep, 'target' | 'checklist' | 'tip'> = {},
): StepInput => ({ title, body, view, target: 'page', ...extra });
const guide = (
  role: Role,
  slug: string,
  title: string,
  description: string,
  category: string,
  minutes: number,
  keywords: string[],
  steps: StepInput[],
): TutorialGuide => {
  const id = `${role}-${slug}`;
  return {
    id,
    role,
    title,
    description,
    category,
    minutes,
    keywords,
    steps: steps.map((s, i) => ({ ...s, id: `${id}-${i + 1}` })),
  };
};

const moduleNames = [
  '1 · The Creator and His Creation',
  '2 · Divine Guidance',
  '3 · Rasulullah (s) – Communicating the Message',
  '4 · The A‘immah (a) – Safeguarding the Message',
  '5 · Upholding the Message during Ghaybah',
  '6 · Roadmap to Self-purification',
  '7 · Societal wellbeing',
  '8 · The Hereafter – Return to the Creator',
];

function curriculumGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'curriculum',
    'Find a topic and prepare a lesson',
    'Choose the right class, band, year and teaching period, then write a practical lesson plan.',
    'Teaching & learning',
    6,
    [
      'Tarbiyah',
      'modules',
      'bands',
      'A1',
      'A2',
      'B1',
      'B2',
      'C1',
      'C2',
      'D1',
      'D2',
      'E1',
      'E2',
      'Islamic Studies',
      'Urdu',
      'Arabic',
      'Quran',
      'lesson plan',
    ],
    [
      step(
        'Choose the class and academic year',
        'In Curriculum, select Planning class and Academic year. A1 and A2 use Band A materials but keep separate plans and completion records; the same applies to each pair through E1 and E2. Urdu and Arabic also have their own class plans.',
        'Curriculum',
        {
          tip: 'If no teaching class appears, ask administration to review your class assignment. Authorised cover staff see the relevant assigned plans.',
        },
      ),
      step(
        'Explore the eight modules',
        'For an Islamic Studies class, choose Curriculum catalogue. Select a module to see the topics for that band, or use Search lesson plans or topics to find a title or lesson code.',
        'Curriculum',
        { checklist: moduleNames },
      ),
      step(
        'Open the teaching material',
        'Use Open module on Tarbiyah, or the topic’s Module, Lesson and Teaching resource links. These open in a new tab. If a direct lesson link is unavailable, use the module page to find it.',
        'Curriculum',
        { tip: 'Tarbiyah may ask you to sign in to your own Tarbiyah account.' },
      ),
      step(
        'Create the plan for this class',
        'Choose Plan lesson beside a topic, or New lesson plan for a custom lesson. Check Planning class, Academic year and Lesson title. Set Planned Sunday and Teaching period when known; leave the date empty to keep the lesson in your year plan.',
        'Curriculum',
        {
          checklist: [
            'Choose period 1 or 2 for the relevant Islamic Studies session.',
            'Use Link to a Sunday activity when the matching programme is available.',
            'An unscheduled plan can be dated later.',
          ],
        },
      ),
      step(
        'Write what another teacher needs',
        'Complete Learning objectives, Teaching sequence & activities, Preparation & materials and Cover teacher notes. Add named resource links, then choose Save lesson plan. Files can be uploaded after the plan has been saved.',
        'Curriculum',
        {
          tip: 'Read any save error before trying again. If someone changed the plan meanwhile, reload the latest version before making further edits.',
        },
      ),
      step(
        'Find and review the plan',
        'Return to Class plan. Search by title and use Plan status to see Planned, Taught or Not scheduled lessons. Open plan to review the saved instructions. A dated plan can remain Awaiting a matching Sunday activity until the timetable is ready.',
        'Curriculum',
      ),
    ],
  );
}

function yearGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'year-plan',
    'Plan lessons for the whole year',
    'Create a dated or undated sequence of Tarbiyah lessons, with holidays and separate teaching periods.',
    'Teaching & learning',
    4,
    ['annual', 'year', 'term', 'bulk', 'holidays', 'periods', 'curriculum'],
    [
      step(
        'Start with the right class',
        'In Curriculum, select the Islamic Studies Planning class and Academic year, then choose Plan the year. The planner uses that class’s Tarbiyah band and keeps its own teaching record.',
        'Curriculum',
      ),
      step(
        'Choose how to spread the lessons',
        'Under Planning approach, choose Give lessons Sunday dates or Create an undated year plan. Select Periods per Sunday. For dated plans, set First planned Sunday and list Skip holidays & special Sundays as YYYY-MM-DD dates separated by commas or new lines.',
        'Curriculum',
      ),
      step(
        'Select topics and preview',
        'Use Year planner module to narrow the list. Tick individual topics or choose Select visible. Then choose Preview year plan and review every proposed Sunday, period and topic.',
        'Curriculum',
        {
          tip: 'The preview identifies topics already planned and periods shared with an existing plan. Review these before adding another record for revision.',
        },
      ),
      step(
        'Save the reviewed sequence',
        'Choose Back to selection to change the choices, or Save annual plan when the preview is right. The new records appear in Class plan, where you can add notes, resources and cover instructions.',
        'Curriculum',
        {
          tip: 'Saving an annual plan creates lesson plans. Sunday programmes are prepared and published separately in the administrator’s Schedule area.',
        },
      ),
    ],
  );
}

function resourceGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'resources',
    'Prepare files, links and a cover handover',
    'Leave the teaching notes and resources an authorised cover teacher needs to take the lesson.',
    'Teaching & learning',
    4,
    [
      'cover',
      'handover',
      'upload',
      'download',
      'files',
      'PDF',
      'PowerPoint',
      'worksheet',
      'links',
      'resources',
    ],
    [
      step(
        'Open the saved lesson',
        'In Curriculum, select the class and year, then Open plan. Read Learning objectives, Teaching sequence & activities, Preparation & materials and Cover teacher notes. Use Edit plan to fill any gaps when you have editing access.',
        'Curriculum',
      ),
      step(
        'Add useful links',
        'In Edit plan, add a resource title and Resource URL so another teacher knows what each link contains. Use Save lesson plan to keep the changes. The saved links appear under Class resources.',
        'Curriculum',
      ),
      step(
        'Upload and check files',
        'In Class resources, choose Upload file and select a supported file. Use Download to check a saved resource. The plan supports up to 20 files, with a maximum of 8 MB per file; use links for larger videos.',
        'Curriculum',
        {
          checklist: [
            'Supported files include PDF, images, text, CSV, Word, Excel and PowerPoint.',
            'Only remove a file when you intend to remove it from this plan.',
            'Class resources are private to authorised teaching and cover staff.',
          ],
        },
      ),
      step(
        'Use the handover when covering',
        'Open the assigned activity from the Sunday calendar and follow its lesson-plan link, or find the authorised plan in Curriculum. Cover access can allow you to read the instructions and download resources even when Edit plan is unavailable.',
        'Curriculum',
        {
          tip: 'If the lesson or resources are missing, ask administration to check the published cover assignment and ask the class teacher to prepare the plan.',
        },
      ),
    ],
  );
}

function completionGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'completion',
    'Record what was taught and what comes next',
    'Mark a lesson taught, leave a reflection and correct the record when needed.',
    'Teaching & learning',
    4,
    ['completed', 'completion', 'mark taught', 'reflection', 'reopen', 'history', 'delete'],
    [
      step(
        'Find the lesson actually taught',
        'In Curriculum, select the class and academic year and find the plan in Class plan. Check its topic, date and period, then choose Mark taught when that control is available.',
        'Curriculum',
      ),
      step(
        'Record the teaching outcome',
        'Enter Date taught and Teaching reflection & handover. Note what was covered, anything to revisit and useful next steps. Choose Confirm lesson taught to save the teaching record for this class.',
        'Curriculum',
        {
          tip: 'A future lesson cannot be recorded early while its planned date remains in the future. Ask the class teacher to correct the planned date if the lesson took place earlier.',
        },
      ),
      step(
        'Review progress and history',
        'Use the Taught status filter or the module’s taught count to review progress. Open the plan to read the Teaching record, and expand Plan history to see earlier changes. Other classes keep their own completion records.',
        'Curriculum',
      ),
      step(
        'Correct or remove a plan deliberately',
        'With editing access, use Reopen on a taught plan, enter Reason for reopening and choose Reopen lesson plan. Earlier completion remains in the history. For an unwanted planned lesson, Delete this plan opens a separate confirmation that also covers its uploaded files.',
        'Curriculum',
        {
          tip: 'You can refine notes and resources on a taught plan. Reopen it before changing its topic or timetable.',
        },
      ),
    ],
  );
}

function registerGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'registers',
    'Take and save a class register',
    'Record each student’s attendance for the correct subject group and Sunday.',
    'Your Sunday',
    3,
    ['attendance', 'register', 'present', 'absent', 'late', 'excused', 'save'],
    [
      step(
        'Choose the Sunday and group',
        'Open Registers. Use Sunday session and Teaching group to select the exact register you are taking. Check the date above Student attendance and confirm the student list is the expected class.',
        'Registers',
      ),
      step(
        'Record each student’s status',
        'Choose Present, Absent, Late or Excused for each student. Existing parent absence notes appear beside the student. Mark all present can fill the class quickly, but review and correct individual exceptions before saving.',
        'Registers',
      ),
      step(
        'Save before changing context',
        'Choose Save register and wait for the saved confirmation. Unsaved register means your changes still need saving. Save before changing the Sunday, teaching group or page.',
        'Registers',
        {
          tip: 'Cancelled Sundays have closed registers. If a student is missing, ask administration to check that they are active and enrolled in this group.',
        },
      ),
    ],
  );
}

function learningGuide(role: 'admin' | 'teacher') {
  return guide(
    role,
    'learning',
    'Share homework and assessment feedback',
    'Publish class learning for families and record individual student feedback.',
    'Teaching & learning',
    5,
    ['learning', 'homework', 'parents', 'publish', 'assessment', 'score', 'feedback'],
    [
      step(
        'Find the class learning area',
        'Open Learning. Choose Lessons or Assessments and use Filter teaching group to narrow the view. Teaching preparation and private cover resources remain in Curriculum; Learning holds the class material and feedback shared here.',
        'Learning',
      ),
      step(
        'Write a lesson and homework',
        'Choose New lesson. Select Teaching group, enter Lesson title and Lesson plan, then add Homework and Homework due when relevant. Review the wording as a parent or student will read it.',
        'Learning',
      ),
      step(
        'Choose whether to publish',
        'Select Publish to the class and its parents when the lesson is ready to share, then use Save changes. Leave it unticked to keep a draft. Use Edit lesson to update a saved lesson.',
        'Learning',
      ),
      step(
        'Record an assessment',
        'Choose Record assessment. Select the Teaching group and Student, then enter Assessment title, Score, Out of, Assessment date and Feedback. Use Save changes after checking the student and result.',
        'Learning',
        {
          tip: 'Assessment feedback is available to the linked family. Keep it constructive, relevant and specific to the student.',
        },
      ),
      step(
        'Review what has been recorded',
        'Open Assessments to check the score, date and feedback. Use Edit when a correction is needed. Return to Lessons to check the published status and homework due date for the class.',
        'Learning',
      ),
    ],
  );
}

function messagesGuide(role: Role) {
  return guide(
    role,
    'messages',
    'Start and reply to a conversation',
    'Keep a discussion with authorised Madrassa contacts in one place.',
    'Communication & support',
    3,
    ['messages', 'chat', 'conversation', 'reply', 'contact', 'participants'],
    [
      step(
        'Choose a conversation',
        'Open Messages and select a conversation from the list. Read its title, participants and previous messages before replying. Only conversations available to your account appear here.',
        'Messages',
      ),
      step(
        'Start a new discussion',
        'Choose New conversation. Enter Conversation title, select the intended Participants from the contacts offered, then choose Create conversation. If there are no authorised contacts, ask administration to check your account links.',
        'Messages',
      ),
      step(
        'Send and confirm your reply',
        'Write in Your message, review the selected conversation and choose Send. Your message appears in the conversation after it is saved. This tutorial leaves sending to you.',
        'Messages',
      ),
    ],
  );
}

function announcementsGuide(role: 'teacher' | 'parent') {
  return guide(
    role,
    'announcements',
    'Read and acknowledge announcements',
    'Find important Madrassa notices and confirm when you have read them.',
    'Communication & support',
    3,
    ['announcements', 'updates', 'notifications', 'read', 'acknowledgement', 'notice'],
    [
      step(
        'Open the community updates',
        'Choose Announcements in the navigation or use the bell in the top bar. Read the subject and full message, including dates and instructions that affect your Sunday.',
        'Announcements',
      ),
      step(
        'Acknowledge when requested',
        'If a notice asks for acknowledgement, choose I have read this after reading it. The button changes to Acknowledged, giving administration your explicit confirmation.',
        'Announcements',
        { tip: 'Opening the page or receiving an email does not itself acknowledge the notice.' },
      ),
      step(
        'Follow up in the right place',
        'Check Announcements for later updates or cancellation notices. For a question needing a reply, use Messages and select an appropriate authorised contact.',
        'Messages',
      ),
    ],
  );
}

function accessGuide(role: Role) {
  const steps = [
    step(
      'Use your own account',
      'Sign in with the email and password linked to your Madrassa account. An invitation may ask you to choose and confirm a password of at least 12 characters. If your account has more than one role, use Workspace to switch to the area you need.',
      'Overview',
      {
        target: 'workspace',
        tip:
          role === 'admin'
            ? 'Administrator and teacher access can belong to the same account. Your administrator permissions include all classes.'
            : 'Ask administration to correct missing roles, classes or family links.',
      },
    ),
    ...(role === 'admin'
      ? [
          step(
            'Complete administrator verification',
            'When sign-in asks for an authenticator, choose Set up authenticator if needed, scan the QR code in your authenticator app and enter the Six-digit authentication code. Choose Verify and continue. If access to the authenticator is lost, contact the responsible administrator for recovery.',
            'Overview',
            { target: 'profile' as const },
          ),
        ]
      : []),
    step(
      'Recover access or resolve missing records',
      'On the sign-in screen, Forgot your password? lets you request a reset using Email address and Send password reset link. Check inbox and spam. If sign-in works but records are missing, ask administration to review your Madrassa membership and links.',
      'Overview',
      { target: 'profile' },
    ),
    step(
      'Refresh and finish securely',
      'Use Refresh workspace if a colleague’s recent update has not appeared. Save any work before changing screens or signing out. Use Sign out on a shared device when you have finished, and return to Help & tutorials whenever you need a guide.',
      'Overview',
      { target: 'refresh' },
    ),
  ];
  return guide(
    role,
    'access',
    'Sign-in, workspace access and getting help',
    'Understand account access, password recovery, refreshing updates and safe sign-out.',
    'Getting started',
    role === 'admin' ? 4 : 3,
    [
      'login',
      'sign in',
      'password',
      'reset',
      'MFA',
      'authenticator',
      'workspace',
      'account',
      'missing',
      'help',
      'refresh',
      'sign out',
    ],
    steps,
  );
}

function calendarGuide(role: 'admin' | 'teacher') {
  const page = role === 'admin' ? 'Schedule' : 'My timetable';
  return guide(
    role,
    'calendar',
    'Keep the Sunday calendar beside your work',
    'Browse weeks, see your next duty and open lesson plans from the calendar.',
    'Your Sunday',
    3,
    [
      'calendar',
      'timetable',
      'Outlook',
      'sticky',
      'panel',
      'collapse',
      'weeks',
      'next duty',
      'export',
    ],
    [
      step(
        'Open or collapse the side panel',
        'Use Sunday calendar in the top bar. On a wide screen it stays on the right while you work; the collapse arrow reduces it to a narrow tab. On a smaller screen the button opens a drawer with its own close control.',
        page,
        { target: 'calendar' },
      ),
      step(
        'Browse another Sunday',
        'Use Previous Sunday, Next Sunday, Calendar Sunday or This Sunday. Day shows timed activity blocks; Agenda shows a list. The side panel keeps its own date while you continue working on the main page.',
        page,
        {
          target: 'calendar',
          tip: 'An empty week means no programme is available in this view. Dated lesson plans may appear as awaiting a timetable without a scheduled time.',
        },
      ),
      step(
        'Check your duty and open the lesson',
        'My timetable shows your actual assigned duties and shared activities. Your next duty highlights what comes next; today’s calendar also shows the current time. Open an activity to read its full instructions and matching lesson plans.',
        page,
        {
          target: 'calendar',
          tip:
            role === 'admin'
              ? 'Your administrator workspace opens All classes by default. You can switch between My timetable and All classes, including in your teacher workspace.'
              : 'If you also have administrator access, All classes is available. Approval to teach a group alone is not an assigned duty.',
        },
      ),
      step(
        'Use the full calendar or export',
        role === 'admin'
          ? 'Schedule shows the working programme for editing. The staff side panel uses the published version when one exists. Export calendar downloads the selected programme; download it again after changes.'
          : 'My timetable gives the calendar more room. Use Export calendar for the displayed programme when available, and download it again after changes. Staff views show published programmes.',
        page,
        {
          tip: 'Calendar times use Europe/London, including British Summer Time. Calendar-file export is a download, not a live Outlook subscription.',
        },
      ),
    ],
  );
}

function staffMailGuides(role: 'admin' | 'teacher'): TutorialGuide[] {
  return [
    guide(
      role,
      'mail-connect',
      'Connect and manage your staff mailbox',
      'Use your existing AMF email address inside your own staff workspace.',
      'Staff email',
      4,
      ['email', 'mailbox', 'connect', 'password', 'signature', 'settings', 'privacy'],
      [
        step(
          'Open your personal Email area',
          'Open Email to reach Your staff email. Your connected mailbox belongs to your account. Having an administrator role or access to every class does not give you access to another staff member’s inbox.',
          'Email',
        ),
        step(
          'Connect your existing AMF address',
          'Choose Connect mailbox and enter your Mailbox address, Mailbox password and Sender name. Use your own existing @almahdifoundation.co.uk mailbox. Connecting an address does not create a new email account at the mail host.',
          'Email',
          {
            tip: 'Your mailbox password may be different from your AMF Connect sign-in password. If you do not have an AMF mailbox yet, ask the administrator responsible for email accounts.',
          },
        ),
        step(
          'Wait for the connection check',
          'Submit Connect mailbox and wait for the result. The app checks the configured mail service before saving your connection. Read any error and check the address or password before trying again. A connection check does not send an email.',
          'Email',
        ),
        step(
          'Keep your sender details up to date',
          'Open Mailbox settings to review your sender name and signature, then choose Save mailbox settings. Use Disconnect mailbox only when you intend to remove this connection and read its confirmation. If your mailbox password changes, reconnect with the updated password.',
          'Email',
        ),
      ],
    ),
    guide(
      role,
      'mail-inbox',
      'Read, find and organise your email',
      'Browse folders, search messages and keep your inbox manageable.',
      'Staff email',
      4,
      [
        'email',
        'inbox',
        'search',
        'folders',
        'unread',
        'starred',
        'archive',
        'trash',
        'attachments',
      ],
      [
        step(
          'Choose a folder and refresh',
          'In Email, use Email folder to choose the inbox or another available folder. Refresh email checks for changes at the mail host. The folders and messages shown belong to the mailbox you connected, including changes made by other email clients.',
          'Email',
        ),
        step(
          'Search the current folder',
          'Enter words in Search email and choose Search. Use Unread or Starred to narrow the current folder. Search checks sections of the folder; Load earlier messages continues into older sections, including after a section with no matches. Refresh when the mailbox changes.',
          'Email',
        ),
        step(
          'Read a message and its files',
          'Open a message to read the sender, recipients and content, and choose an attachment to download it. Related messages in this folder shows matching messages available in the current folder; it is not a complete conversation across every folder. On a phone, Back to messages returns to the list.',
          'Email',
          {
            tip: 'Remote email content is blocked to avoid automatically contacting external image and tracking servers.',
          },
        ),
        step(
          'Keep messages organised',
          'Use Mark read or Mark unread and Star message or Unstar message to change a message’s state. Archive, Move to trash and Move message move it to an available folder. Check the destination before confirming; these actions change the actual mailbox.',
          'Email',
        ),
      ],
    ),
    guide(
      role,
      'mail-compose',
      'Write, reply to and forward email',
      'Prepare a message from your connected mailbox and review it before sending.',
      'Staff email',
      5,
      [
        'email',
        'compose',
        'send',
        'reply',
        'forward',
        'attachments',
        'cc',
        'bcc',
        'recipients',
        'formatting',
        'bold',
        'lists',
        'links',
      ],
      [
        step(
          'Start a message and check recipients',
          'Choose Compose. Enter the main recipients in To, with Cc or Bcc where needed. Review every address before sending, especially when discussing a child or family. The message is sent from your connected mailbox rather than an address chosen by another user.',
          'Email',
        ),
        step(
          'Write the message and add files',
          'Complete Subject and Message, then use Add attachments for files you want to include. Check each filename and the displayed attachment limits. Remove an unintended file before continuing and review your sender details and signature.',
          'Email',
        ),
        step(
          'Format your message',
          'Select text in Message, then use the formatting toolbar for bold, italic or underline. Use bullet or numbered lists to organise information. To add a link, select its text, choose Insert link and enter a web address or a mailto: email link. Undo and Redo let you correct changes; Clear formatting removes formatting from the selection. Your formatting is kept when you save and reopen a draft.',
          'Email',
          {
            tip: 'Keep messages easy to read: use short paragraphs, descriptive link text and formatting to highlight the parts that need attention.',
          },
        ),
        step(
          'Reply or forward with the right audience',
          'From an open message, choose Reply, Reply all or Forward. Check the resulting To and Cc recipients rather than assuming everyone needs the response. Review the quoted content before forwarding, and check whether any files need to be attached again.',
          'Email',
        ),
        step(
          'Send when you are ready',
          'Review the recipients, subject, content and attachments, then choose Send email once. Wait for the result and use Check send status if offered. If sending is unavailable for this environment, choose Save draft; connecting a mailbox does not enable sending by itself.',
          'Email',
          {
            tip: 'This personal mailbox is separate from administrator Communications broadcasts to parent audiences.',
          },
        ),
      ],
    ),
    guide(
      role,
      'mail-drafts-status',
      'Save drafts and understand send results',
      'Keep unfinished work and handle an uncertain send without creating duplicate emails.',
      'Staff email',
      4,
      ['email', 'drafts', 'save', 'sent', 'accepted', 'delivered', 'unknown', 'status', 'retry'],
      [
        step(
          'Save a draft in AMF Connect',
          'Choose Save draft to keep the current message in the app’s Drafts area. These drafts are saved with your account in AMF Connect. Mailbox drafts is the separate Drafts folder at the email host; app drafts do not automatically synchronise into other email clients.',
          'Email',
        ),
        step(
          'Return to unfinished work',
          'Open Drafts and select a saved message to continue. Save changes explicitly. If you use Close composer with unsaved edits, choose Save and close, Discard changes or Keep writing. Read a save conflict before continuing so you do not overwrite newer work.',
          'Email',
        ),
        step(
          'Act on a confirmed send result',
          'Accepted by your mail server means the host accepted the email for sending; it does not confirm delivery to, or reading by, the recipient. A partial result means some recipients were accepted and others rejected. Review the recipient result before deciding what to do next.',
          'Email',
          {
            tip: 'After a definite rejection, choose Edit rejected draft, correct the cause and save your changes. A deliberate new Send email action creates a new attempt. Only use this when the server has confirmed rejection.',
          },
        ),
        step(
          'Handle uncertainty without sending twice',
          'If the result is unknown or still sending, use Check send status and review your mailbox before taking further action. The app does not automatically resend an uncertain email. A separate Sent-folder copy failure can occur after the email was accepted; do not resend simply to create that copy.',
          'Email',
          {
            tip: 'After an accepted, partial or rejected result, you may delete the saved AMF draft when you no longer need it. This does not remove the mail server’s Sent copy. Drafts with an unknown or pending outcome stay protected from deletion.',
          },
        ),
      ],
    ),
  ];
}

const ADMIN: TutorialGuide[] = [
  guide(
    'admin',
    'welcome',
    'Your administrator first steps',
    'A guided route through the areas that keep Sunday organised.',
    'Getting started',
    5,
    ['welcome', 'start', 'onboarding', 'administrator', 'overview'],
    [
      step(
        'Welcome to your Madrassa workspace',
        'Overview brings together the selected Sunday’s staffing, confirmations, arrivals and preparation tasks. This guide shows you where to work. Tutorial progress records the steps you have read; use each screen’s own controls to save or publish changes.',
        'Overview',
      ),
      step(
        'One account can have several roles',
        'Use Workspace to move between your administrator, teacher or parent areas when they are assigned to your account. Your administrator access includes all classes. Each workspace has its own relevant tutorials.',
        'Overview',
        { target: 'workspace' },
      ),
      step(
        'Start with the programme',
        'In Schedule, choose an existing Sunday or New Sunday. Build lessons, breaks, assemblies, Salah or special activities, then review and publish the programme when ready.',
        'Schedule',
      ),
      step(
        'Make staffing your daily check',
        'In Staff & cover, check who has confirmed, who has arrived and which duties need cover. Use Planning before Sunday and Live arrivals on the day.',
        'Staff & cover',
      ),
      step(
        'Keep teaching connected',
        'Curriculum holds each class’s plans, resources and teaching record. Registers records student attendance. The Sunday calendar stays available beside your work and opens the matching lesson handover.',
        'Curriculum',
        { target: 'calendar' },
      ),
      step(
        'Return for any task',
        'Help & tutorials contains guides for accounts, families, fees, communication and every other administrator area. Choose a guide, pause when needed and return to it later.',
        'Help & tutorials',
        { target: 'help' },
      ),
    ],
  ),
  guide(
    'admin',
    'schedule',
    'Build, publish and revise a Sunday',
    'Arrange a normal teaching day or a flexible programme for a Jashan or other activity.',
    'Sunday operations',
    6,
    [
      'Sunday',
      'schedule',
      'Jashan',
      'assembly',
      'break',
      'Salah',
      'draft',
      'publish',
      'duplicate',
      'cancel',
      'tasks',
    ],
    [
      step(
        'Create or choose the Sunday',
        'In Schedule, use Sunday session to open a programme. Choose New Sunday to enter Sunday date and Programme title, then Create Sunday. Duplicate starts a separate draft based on an existing programme; review its date and allocations.',
        'Schedule',
      ),
      step(
        'Add the activities in time order',
        'Choose Add activity. Enter Activity title, Activity type, Location, Starts and Ends. Choose Visible to and the relevant teaching groups. Add clear Instructions for the people who will use the activity.',
        'Schedule',
        {
          checklist: [
            'Use Lesson for teaching, and the appropriate type for Jashan, Assembly, Break, Salah or other activities.',
            'Check overlapping times and transition gaps.',
            'Use Staff only for internal instructions that families should not see.',
          ],
        },
      ),
      step(
        'Add the required staffing',
        'Set Required staff and Staff responsibility, then review Planned staff allocations. Select the teaching group, responsibility and Assigned staff for each duty, or leave it unassigned to arrange later. Save the activity and review the Draft staffing overview.',
        'Schedule',
      ),
      step(
        'Prepare and publish',
        'Use Add a preparation task for anything that must be ready, including essential tasks. In Overview, tick preparation tasks after completing them. Review activity times, audience, staffing and the programme date, then choose Publish programme. Staff and parents receive the published view allowed by their account.',
        'Schedule',
        {
          tip: 'Saving activities keeps them in the working draft. The tutorial never publishes a programme for you.',
        },
      ),
      step(
        'Revise a published programme',
        'Choose Edit a new revision, open an activity and edit or remove it as needed. Publish programme when the revision is ready. Staff continue to see the previous published programme while you prepare changes; use Staff & cover for cover changes to the published Sunday.',
        'Schedule',
      ),
      step(
        'Handle cancellation and cleanup',
        'Cancel Sunday asks for a reason and explicit confirmation, then Cancel Sunday and prepare notice creates a notice draft. Review and publish that draft in Communications. Delete unpublished draft is only suitable for a draft that has never been published or used for attendance.',
        'Schedule',
        {
          tip: 'Use Export calendar again after programme changes. A downloaded calendar file does not update itself.',
        },
      ),
    ],
  ),
  guide(
    'admin',
    'staff-cover',
    'Track attendance and resolve staff shortages',
    'See confirmations separately from arrivals and assign eligible cover for the correct programme.',
    'Sunday operations',
    5,
    [
      'staff',
      'shortage',
      'cover',
      'absence',
      'last minute',
      'late',
      'arrival',
      'confirmed',
      'no show',
    ],
    [
      step(
        'Select the Sunday you are managing',
        'Open Staff & cover and check Sunday session. The programme notice explains whether staffing is using the published programme or an unpublished draft. Separate schedule revisions stay in Schedule.',
        'Staff & cover',
      ),
      step(
        'Check availability',
        'Use All, Pending, Confirmed and Unavailable to review the staff register. Update a person’s Availability when they inform you of a change. A confirmed response records their intention to attend.',
        'Staff & cover',
      ),
      step(
        'Record what happens on the day',
        'Update Arrival to Checked in, Late, Checked out or No show as appropriate. In Resolve cover gaps, switch from Planning to Live arrivals to assess who is actually available for the day’s duties.',
        'Staff & cover',
        {
          tip: 'Confirmation and arrival are separate records. A teacher saying “I’ll be there” has not yet checked in.',
        },
      ),
      step(
        'Find and assign eligible cover',
        'For a gap, choose Find cover. Review the staff offered and choose Assign cover for the intended person. The list considers approved responsibilities and groups, availability, clearance and overlapping assignments.',
        'Staff & cover',
        {
          tip: 'If no one is eligible, review the staff profile and competing duties. Record genuine approvals and availability before retrying.',
        },
      ),
      step(
        'Check the result and handover',
        'Review Assigned duties and the remaining gaps after the change. Ask the cover teacher to open the assigned calendar activity and lesson plan. Overview gives you a summary of expected staff, confirmations, check-ins and coverage gaps.',
        'Overview',
      ),
    ],
  ),
  guide(
    'admin',
    'staff-setup',
    'Add staff and record teaching approvals',
    'Connect an account to its staff profile and record the responsibilities it can cover.',
    'People & access',
    4,
    [
      'staff',
      'teacher',
      'assistant',
      'supervisor',
      'approval',
      'safeguarding',
      'clearance',
      'profile',
    ],
    [
      step(
        'Create or link the account',
        'In Staff & cover, choose Add staff to create a teacher account with a staff profile. If an existing account has no staff profile, use Link existing account. Secure invitations are managed separately in Accounts.',
        'Staff & cover',
      ),
      step(
        'Open the staff profile',
        'Choose Manage beside a staff member. Check Full name, Email, Phone and Linked account. Keep Active member of staff selected only while that person is active.',
        'Staff & cover',
      ),
      step(
        'Record genuine approvals',
        'Review Approved responsibilities and the teaching groups. Record Approved safeguarding clearance recorded and the Clearance review date only after the relevant review has been completed.',
        'Staff & cover',
        {
          tip: 'A newly created teacher account is not automatically approved for duties. These profile records determine eligibility for cover.',
        },
      ),
      step(
        'Save and confirm eligibility',
        'Choose Save changes. Review the profile and use the appropriate programme’s cover chooser to see whether the person is eligible for a duty. Account access to classes and staff teaching approval are managed in their respective areas.',
        'Staff & cover',
      ),
    ],
  ),
  guide(
    'admin',
    'families',
    'Manage students, families and subject groups',
    'Keep each child’s parent links and independent Urdu, Arabic and Islamic Studies groups accurate.',
    'People & access',
    4,
    [
      'students',
      'families',
      'children',
      'parents',
      'groups',
      'classes',
      'Urdu',
      'Arabic',
      'Islamic Studies',
      'emergency contact',
    ],
    [
      step(
        'Review the teaching groups',
        'Open Classes and select All subjects, Urdu, Arabic or Islamic Studies. Open a class card to review its students. A child can belong to a different group in each subject; Islamic Studies runs from A1 to E2.',
        'Classes',
      ),
      step(
        'Create or locate a student',
        'Open Students and use Search students, or choose Add student. Enter Student name, Date of birth when known and Emergency contact. Check Currently enrolled for an active student.',
        'Students',
      ),
      step(
        'Link the correct family and groups',
        'Under Linked parent accounts, select the child’s verified parent or guardian accounts. Select the correct teaching groups for each subject and use Save changes. If the parent account is missing, create it in Accounts first.',
        'Students',
        {
          tip: 'Family links determine which children and records a parent can see. Check the selected names and email addresses before saving.',
        },
      ),
      step(
        'Keep changes current',
        'Use Manage profile to change a child’s groups, contact details or enrolment status. Review the affected Classes and Registers afterwards. When leaving the Madrassa, clear Currently enrolled as appropriate instead of recreating the child under a new name.',
        'Students',
      ),
    ],
  ),
  registerGuide('admin'),
  curriculumGuide('admin'),
  yearGuide('admin'),
  resourceGuide('admin'),
  completionGuide('admin'),
  learningGuide('admin'),
  guide(
    'admin',
    'leave',
    'Review leave and arrange the resulting cover',
    'Decide planned absences and check the affected Sunday duties.',
    'Sunday operations',
    3,
    ['HR', 'leave', 'time away', 'absence', 'approve', 'decline'],
    [
      step(
        'Review the request',
        'Open HR & leave. Read the staff member, every requested Sunday and Reason / information for management. Pending requests need a decision; the metrics show how many are awaiting review.',
        'HR & leave',
      ),
      step(
        'Record the decision',
        'Choose Approve or Decline on the relevant pending request. Approved leave affects the relevant Sunday staffing. If you have a linked staff profile, Request leave lets you submit your own dates for review.',
        'HR & leave',
      ),
      step(
        'Resolve affected duties',
        'Open Staff & cover for each affected Sunday and review availability and gaps. Use Find cover to arrange eligible cover. For an imminent absence, make sure the person’s Sunday availability also reflects that they cannot attend.',
        'Staff & cover',
      ),
    ],
  ),
  guide(
    'admin',
    'finance',
    'Create invoices and record received payments',
    'Keep a clear fee ledger, including partial payments and remaining balances.',
    'Community & payments',
    4,
    [
      'fees',
      'payments',
      'finance',
      'invoice',
      'receipt',
      'partial payment',
      'bank',
      'cash',
      'card',
    ],
    [
      step(
        'Review the fee ledger',
        'Open Finance. Total fees, Received and Outstanding summarise the recorded invoices and payments. Use All, Outstanding or Paid to focus the list.',
        'Finance',
      ),
      step(
        'Create an invoice',
        'Choose Create invoice. Select Student, enter Description, Amount (£) and Due date, then choose Create invoice after checking the details. Open View invoice to review the saved balance and history.',
        'Finance',
      ),
      step(
        'Record money already received',
        'Inside View invoice, choose Record payment. Enter Amount received (£), Method, Received on and Reference, then Record payment. Enter a partial amount when only part of the fee has been received.',
        'Finance',
        {
          tip: 'This records an existing receipt. It does not charge a bank account or card; Card payment received elsewhere is a record of an external payment.',
        },
      ),
      step(
        'Reconcile and correct the ledger',
        'Check Payment history and Outstanding balance after saving. Edit invoice changes its invoice details. Use Reports → Export fee ledger CSV for reconciliation, and resolve an incorrect receipt with administration before recording further payments.',
        'Finance',
      ),
    ],
  ),
  guide(
    'admin',
    'communications',
    'Publish updates and review email delivery',
    'Prepare the right audience, channels and acknowledgement request for each update.',
    'Community & payments',
    5,
    [
      'communications',
      'email',
      'mass',
      'bulk',
      'announcement',
      'push',
      'audience',
      'delivery',
      'preview',
      'acknowledgement',
    ],
    [
      step(
        'Prepare a clear update',
        'Open Communications and choose Create update. Select Audience: All parents, All staff, Parents and staff or Selected groups. Enter Subject and Your message, then choose the appropriate Message purpose.',
        'Communications',
      ),
      step(
        'Choose channels and acknowledgement',
        'Select the Delivery channels you need: In-app announcement, Email and/or Push. If a response is needed, select Ask recipients to acknowledge this update. For Selected groups, review the chosen classes.',
        'Communications',
        {
          tip: 'External email and push depend on configured providers and recipient preferences. Selecting a channel does not make delivery available automatically.',
        },
      ),
      step(
        'Save and review the draft',
        'Choose Save draft. Check the draft’s wording, audience and channels; use Edit to correct it. Saving a draft does not send it. Choose Publish only when the update is ready to share.',
        'Communications',
      ),
      step(
        'Check actual delivery records',
        'After publication, open Delivery details. Review each recipient, channel, status and any error. Preview records are previews; Sent records provider acceptance. Read acknowledgements are separate confirmations from recipients.',
        'Communications',
        {
          tip: 'In an environment with external delivery disabled, review preview-only records without treating them as sent emails or notifications.',
        },
      ),
      step(
        'Send a follow-up when needed',
        'Use Create follow-up on a published update to prepare a new draft with fresh acknowledgement tracking. Review cancellation notices created by Schedule before publishing them to the community.',
        'Communications',
      ),
    ],
  ),
  messagesGuide('admin'),
  ...staffMailGuides('admin'),
  guide(
    'admin',
    'reports',
    'Export records and review activity history',
    'Use attendance, fees and recorded changes to support administration.',
    'Settings & reports',
    3,
    ['report', 'CSV', 'export', 'attendance', 'fee ledger', 'audit', 'history'],
    [
      step(
        'Read the summary in context',
        'Open Reports. Student attendance summarises marked records, Published Sundays counts published programmes and Outstanding fees shows the recorded balance. A blank percentage means there are no attendance marks to summarise.',
        'Reports',
      ),
      step(
        'Download the appropriate report',
        'Choose Export attendance CSV for student, group, Sunday, status and note records. Choose Export fee ledger CSV for invoices, received amounts and balances in GBP. Open the downloaded file in your spreadsheet application.',
        'Reports',
      ),
      step(
        'Review recent changes',
        'Use Activity history to see when recent actions were recorded and by whom. Compare the relevant source screen when investigating a change. Treat downloaded student and financial records as Madrassa records and share them only with the appropriate people.',
        'Reports',
      ),
    ],
  ),
  guide(
    'admin',
    'accounts',
    'Create accounts, assign roles and manage access',
    'Give each person the correct workspaces, classes and invitation route.',
    'People & access',
    5,
    [
      'accounts',
      'invite',
      'invitation',
      'role',
      'administrator',
      'teacher',
      'parent',
      'archive',
      'access',
    ],
    [
      step(
        'Find or create the person’s account',
        'Open Accounts. Search by name or email and use Active, Archived or All to review existing accounts. Choose Create account only when a new record is needed.',
        'Accounts',
      ),
      step(
        'Choose all required workspaces',
        'Enter Full name and Email address and select Admin, Teacher and/or Parent under Workspaces. An administrator may also teach. Administrators receive access to all teaching groups; a teacher without admin access needs the correct group selections.',
        'Accounts',
      ),
      step(
        'Complete the related links',
        'Keep Active account selected and choose Create account or Save account. Link parents to children in Students. Review staff responsibilities, teaching groups and safeguarding in Staff & cover before assigning duties.',
        'Accounts',
      ),
      step(
        'Invite when that action is enabled',
        'Use Invite when available, review the recipient and choose Send account invitation. In a demonstration the action is Preview invitation. If the page says invitations are disabled, prepare accounts now and have administration complete authorised sign-in setup.',
        'Accounts',
        {
          tip: 'Link an existing verified account is an advanced route for a verified authentication user. Leave it blank unless you are completing that verified link.',
        },
      ),
      step(
        'Change or archive access',
        'Use Manage to update roles or groups. Clear Active account and Save account to archive access while keeping existing attendance and learning records linked. Confirm the intended person before changing administrator access.',
        'Accounts',
      ),
    ],
  ),
  guide(
    'admin',
    'settings',
    'Set Madrassa defaults and manage public pages',
    'Maintain contact details, Sunday defaults, reminder timings and website content.',
    'Settings & reports',
    4,
    ['settings', 'contact email', 'reminders', 'defaults', 'website', 'public pages', 'publish'],
    [
      step(
        'Review organisation details',
        'Open Settings. In Organisation & reminders, check Organisation name and Contact email. Use the address parents should contact for enquiries and payment arrangements.',
        'Settings',
      ),
      step(
        'Set Sunday defaults and reminder timings',
        'Review Default start, Default end, Ask for confirmation (days before) and Remind unconfirmed staff (days before). Choose Save changes when correct. Programmes use Europe/London, including British Summer Time.',
        'Settings',
        {
          tip: 'These defaults support planning. Review each Sunday’s actual activities and times in Schedule; external delivery still depends on the configured delivery service.',
        },
      ),
      step(
        'Prepare website content',
        'In Public website pages, choose New page or Edit page. Enter Page title, Page address and Content. Page addresses use lowercase letters, numbers and hyphens. Review whether Publish on the public site should be selected before saving.',
        'Settings',
      ),
      step(
        'Review the resulting page',
        'Use Open public site to check the AMF Connect homepage and published content in a new tab. A saved draft remains available to edit in Settings until you choose to publish it.',
        'Settings',
      ),
    ],
  ),
  calendarGuide('admin'),
  accessGuide('admin'),
];

const TEACHER: TutorialGuide[] = [
  guide(
    'teacher',
    'welcome',
    'Your teacher first steps',
    'A quick route from confirming attendance to a prepared and recorded lesson.',
    'Getting started',
    5,
    ['welcome', 'start', 'onboarding', 'teacher', 'overview'],
    [
      step(
        'Start with your Sunday',
        'Overview shows your selected programme, teaching groups and quick actions. Check the Sunday date before updating availability. This tutorial shows where to work; you use the screen’s own controls when ready to save a real change.',
        'Overview',
      ),
      step(
        'Confirm and keep management informed',
        'For a published Sunday, use I’ll be there, Not sure yet or I can’t attend. On the day, record I’ve arrived or Running late. These updates help administration see staffing gaps early.',
        'Overview',
      ),
      step(
        'Keep your timetable close',
        'Use Sunday calendar to see assigned duties beside your work. Browse weeks and open an activity for its instructions and matching lesson plans. My timetable opens a larger calendar view.',
        'My timetable',
        { target: 'calendar' },
      ),
      step(
        'Prepare the teaching handover',
        'In Curriculum, choose your class and year. Plan lessons, add files and links, and leave Cover teacher notes. Mark taught after teaching and record what the next teacher should know.',
        'Curriculum',
      ),
      step(
        'Record attendance and share learning',
        'Use Registers to save each class’s attendance. Learning is where you share lesson information and homework with parents and record student assessment feedback.',
        'Registers',
      ),
      step(
        'Find help for every task',
        'Help & tutorials contains detailed guides for lesson planning, cover, leave and communication. If you also have another role, switching Workspace changes the tutorials to match that role.',
        'Help & tutorials',
        { target: 'help' },
      ),
    ],
  ),
  guide(
    'teacher',
    'availability',
    'Confirm attendance, report lateness and check in',
    'Keep management informed before Sunday and when you arrive.',
    'Your Sunday',
    4,
    ['attendance', 'availability', 'confirm', 'late', 'ETA', 'absence', 'check in', 'arrived'],
    [
      step(
        'Check the published Sunday',
        'Open Overview and select Sunday session. Check the displayed date. Availability controls appear for a linked staff profile and a published programme; ask administration if your staff account or upcoming session is missing.',
        'Overview',
      ),
      step(
        'Confirm your availability',
        'Choose I’ll be there, Not sure yet or I can’t attend. The status updates after saving. If your plans change, update the response promptly so administration can arrange cover.',
        'Overview',
        {
          tip: 'For an imminent absence, update this Sunday response even if you have also submitted a leave request.',
        },
      ),
      step(
        'Tell the team if you are running late',
        'Choose Running late, enter Expected arrival and an Optional note, then choose Update arrival. Management can see that arrival update when arranging the day.',
        'Overview',
      ),
      step(
        'Record your actual arrival',
        'Choose I’ve arrived once you arrive. Your availability and arrival badges describe different things. Completed or cancelled programmes have closed attendance-confirmation controls; check Announcements for any changes.',
        'Overview',
      ),
    ],
  ),
  calendarGuide('teacher'),
  guide(
    'teacher',
    'classes',
    'Find your classes and enrolled students',
    'Review the groups you teach and open the correct attendance register.',
    'Your Sunday',
    3,
    ['classes', 'groups', 'students', 'Urdu', 'Arabic', 'Islamic Studies', 'enrolment'],
    [
      step(
        'Choose the subject',
        'Open Classes and filter by All subjects, Urdu, Arabic or Islamic Studies. The list shows groups available to your account, with the student count on each class card.',
        'Classes',
      ),
      step(
        'Open and check the class',
        'Choose a class card to review the student list, subject groups and active status. Each subject has independent group placement. Ask administration to correct a missing child or an incorrect class allocation.',
        'Classes',
      ),
      step(
        'Continue to attendance',
        'Use Open attendance registers, then select the correct Sunday session and Teaching group before marking attendance. Choose the same class and year in Curriculum when preparing its lesson plans.',
        'Registers',
      ),
    ],
  ),
  registerGuide('teacher'),
  curriculumGuide('teacher'),
  yearGuide('teacher'),
  resourceGuide('teacher'),
  completionGuide('teacher'),
  learningGuide('teacher'),
  guide(
    'teacher',
    'leave',
    'Request leave and check your staff profile',
    'Plan time away while keeping urgent Sunday availability up to date.',
    'Your Sunday',
    3,
    ['leave', 'availability', 'HR', 'time away', 'absence', 'profile', 'approval'],
    [
      step(
        'Review your existing requests',
        'Open Availability & leave. Check Leave requests for the dates, reason and current status of each request. Your staff profile shows your recorded responsibilities and approved groups.',
        'Availability & leave',
      ),
      step(
        'Submit the dates and reason',
        'Choose Request leave. Tick the relevant Upcoming Sundays or add Another Sunday, enter Reason / information for management and choose Submit leave request. The request is submitted for administration to review.',
        'Availability & leave',
      ),
      step(
        'Check the decision and urgent changes',
        'Return to Leave requests to see whether it is pending, approved or declined. If you cannot attend an imminent session, also use I can’t attend on Overview so the staffing gap is visible immediately. Ask administration to correct any staff-profile details.',
        'Overview',
      ),
    ],
  ),
  announcementsGuide('teacher'),
  messagesGuide('teacher'),
  ...staffMailGuides('teacher'),
  accessGuide('teacher'),
];

const PARENT: TutorialGuide[] = [
  guide(
    'parent',
    'welcome',
    'Your parent first steps',
    'Find the information that keeps your family connected to the Madrassa.',
    'Getting started',
    4,
    ['welcome', 'start', 'onboarding', 'parent', 'family', 'overview'],
    [
      step(
        'Meet your family’s home screen',
        'Overview brings together your linked children, the selected Sunday, important notices, homework and family fees. This guide shows where to look; any real report or message is submitted only through its own screen.',
        'Overview',
      ),
      step(
        'Check your children’s details',
        'Open My children to see each child’s subject groups and learning progress. If a child or group is missing or incorrect, ask administration to review the family links.',
        'My children',
      ),
      step(
        'Know what is coming up',
        'Calendar shows the Sunday programme relevant to your family. Browse another week, open an activity for details and check notices when a programme changes.',
        'Calendar',
      ),
      step(
        'Keep the Madrassa informed',
        'Use Report absence for an upcoming published Sunday when your child cannot attend. Read Announcements and choose I have read this when an acknowledgement is requested.',
        'Announcements',
      ),
      step(
        'Follow learning and fees',
        'Learning contains shared lessons, homework and assessment feedback. Fees & payments shows invoices and recorded payments. Messages lets you speak with authorised Madrassa contacts.',
        'Learning',
      ),
      step(
        'Return for help whenever you need it',
        'Help & tutorials has short guides for every parent task. Use Workspace to change role only if another workspace has been assigned to your account.',
        'Help & tutorials',
        { target: 'help' },
      ),
    ],
  ),
  guide(
    'parent',
    'children',
    'Find each child’s groups and progress',
    'Check the family records linked to your account.',
    'Your family',
    3,
    ['children', 'child', 'family', 'groups', 'classes', 'progress', 'missing'],
    [
      step(
        'Open your children’s records',
        'Choose My children. Use Search students if several children are listed. Each child’s card shows the linked subject groups and active enrolment status.',
        'My children',
      ),
      step(
        'Read the learning progress',
        'Choose Learning progress on the relevant child’s card to read recorded assessment scores and feedback. Learning also holds the class lessons and homework shared with your family.',
        'My children',
      ),
      step(
        'Ask for a correction when needed',
        'If a child, group or family link is wrong, contact administration through Messages using an available authorised contact. Administration manages these links. Report absence is available on each child’s card for an upcoming Sunday.',
        'My children',
      ),
    ],
  ),
  guide(
    'parent',
    'absence',
    'Report your child’s absence',
    'Tell the Madrassa which child cannot attend an upcoming published Sunday.',
    'Your family',
    3,
    ['absence', 'absent', 'attendance', 'child', 'report', 'Sunday'],
    [
      step(
        'Choose the correct child',
        'On Overview or My children, find the child’s card and choose Report absence. Check the child’s name in the form before continuing.',
        'My children',
      ),
      step(
        'Choose the Sunday and add a note',
        'Select Sunday session from the available upcoming published programmes. Add an Optional note for the Madrassa with anything the teaching team should know.',
        'My children',
        {
          tip: 'If the Sunday is not listed, it may not be published yet. Contact administration rather than selecting the wrong date.',
        },
      ),
      step(
        'Submit and check the confirmation',
        'Choose Report absence and wait for the confirmation. This records a parent-reported absence against the child’s teaching groups for the selected Sunday. Contact the Madrassa if the report needs correcting.',
        'My children',
      ),
    ],
  ),
  guide(
    'parent',
    'calendar',
    'Browse the family Sunday calendar',
    'Find activity times, locations and changes to the programme.',
    'Your family',
    3,
    ['calendar', 'Sunday', 'timetable', 'weeks', 'activities', 'dismissal', 'export'],
    [
      step(
        'Choose the Sunday',
        'Open Calendar. Use Previous Sunday, Next Sunday, Calendar Sunday or This Sunday to choose a week. Check the date and programme status before making plans for arrival or collection.',
        'Calendar',
      ),
      step(
        'Read the activity details',
        'Day shows timed activity blocks and Agenda gives a list. Open an activity to read its full time, location and instructions. The view includes activities available to your family and your children’s groups.',
        'Calendar',
        {
          tip: 'A week with no published programme will show an empty state. Check Announcements for cancellations or other updates.',
        },
      ),
      step(
        'Keep a copy if useful',
        'Use Export calendar when a programme is available to download its calendar file. Download it again after changes. The times use Europe/London, including British Summer Time.',
        'Calendar',
        {
          tip: 'The file is a calendar download, not a live subscription. The app and current announcements remain the places to check for updates.',
        },
      ),
    ],
  ),
  guide(
    'parent',
    'learning',
    'Read homework and assessment feedback',
    'Follow what has been shared for your children’s classes.',
    'Your family',
    3,
    ['learning', 'homework', 'assessment', 'score', 'feedback', 'progress', 'lesson'],
    [
      step(
        'Find the shared lessons',
        'Open Learning and choose Lessons. Use Filter teaching group to find the relevant subject or class, then read the lesson information that has been published for the family.',
        'Learning',
      ),
      step(
        'Check homework and due dates',
        'Look for At home on a lesson card and read the homework instructions and due date when provided. Overview also summarises recently shared homework.',
        'Learning',
        {
          tip: 'An empty homework or lesson view means nothing matching that filter has been shared yet. You can ask the teacher through Messages.',
        },
      ),
      step(
        'Read the assessment feedback',
        'Choose Assessments to see the student, subject group, score and feedback. Use the child’s Learning progress button in My children for an individual view. Contact the Madrassa if you need help understanding a result.',
        'Learning',
      ),
    ],
  ),
  guide(
    'parent',
    'fees',
    'Check fees, balances and payment history',
    'See what the Madrassa has invoiced and recorded for your family.',
    'Community & payments',
    3,
    ['fees', 'payment', 'invoice', 'balance', 'receipt', 'bank', 'cash'],
    [
      step(
        'Review the family balance',
        'Open Fees & payments. Check Total fees, Received and Outstanding. Use All, Outstanding or Paid to find the invoice you need.',
        'Fees & payments',
      ),
      step(
        'Open an invoice',
        'Choose View invoice. Review the student, description, due date, total, Outstanding balance and Payment history. A partial payment leaves the remaining balance visible.',
        'Fees & payments',
      ),
      step(
        'Arrange or query a payment',
        'Use the contact details shown on the page to arrange payment with the Madrassa or query a record. Payments shown here are recorded by administration; there is no online card checkout on this screen.',
        'Fees & payments',
        {
          tip: 'If you have paid but the record is missing, give administration the payment date and reference so they can reconcile it.',
        },
      ),
    ],
  ),
  announcementsGuide('parent'),
  messagesGuide('parent'),
  accessGuide('parent'),
];

/** Returns only the current workspace's static guide catalogue. */
export function tutorialsFor(role: Role): TutorialGuide[] {
  if (role === 'admin') return ADMIN;
  if (role === 'teacher') return TEACHER;
  if (role === 'parent') return PARENT;
  return [];
}

export function quickStartFor(role: Role): TutorialGuide {
  const first = tutorialsFor(role).find((item) => item.id === `${role}-welcome`);
  if (!first) throw new Error('No tutorial is available for this workspace.');
  return first;
}

const PAGE_GUIDES: Record<Role, Record<string, string>> = {
  admin: {
    Overview: 'welcome',
    Schedule: 'schedule',
    'Staff & cover': 'staff-cover',
    Classes: 'families',
    Students: 'families',
    Registers: 'registers',
    Curriculum: 'curriculum',
    'HR & leave': 'leave',
    Finance: 'finance',
    Communications: 'communications',
    Learning: 'learning',
    Messages: 'messages',
    Email: 'mail-inbox',
    Reports: 'reports',
    Accounts: 'accounts',
    Settings: 'settings',
    'Help & tutorials': 'welcome',
  },
  teacher: {
    Overview: 'availability',
    'My timetable': 'calendar',
    Classes: 'classes',
    Registers: 'registers',
    Curriculum: 'curriculum',
    Learning: 'learning',
    'Availability & leave': 'leave',
    Announcements: 'announcements',
    Messages: 'messages',
    Email: 'mail-inbox',
    'Help & tutorials': 'welcome',
  },
  parent: {
    Overview: 'welcome',
    'My children': 'children',
    Calendar: 'calendar',
    Learning: 'learning',
    'Fees & payments': 'fees',
    Announcements: 'announcements',
    Messages: 'messages',
    'Help & tutorials': 'welcome',
  },
};

export function guideForPage(role: Role, view: string): TutorialGuide | undefined {
  const slug = PAGE_GUIDES[role]?.[view];
  return tutorialsFor(role).find((item) => item.id === `${role}-${slug}`);
}
