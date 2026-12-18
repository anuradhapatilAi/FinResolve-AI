# FinResolve AI

### Intelligent Banking Complaint Classification, Risk Prioritization and Resolution Support

FinResolve AI is an AI-powered financial complaint triage system designed to support banking operations through automated complaint classification, department routing, risk prioritization, similar-case retrieval, and response drafting.

## Project Highlights

- Analyzed 8,000 real consumer complaints from the CFPB.
- Classified complaints into eight financial product categories.
- Evaluated six machine learning, deep learning, retrieval and LLM approaches.
- Achieved 83.1% overall classification accuracy and 92.8% accuracy on high-confidence cases.
- Developed a human-in-the-loop complaint resolution workflow.

## Technology Stack

Python, PyTorch, scikit-learn, Hugging Face Transformers, Qwen2.5-1.5B-Instruct, BM25, Pandas and Google Colab.

## Model Performance

| Model | Accuracy |
|---|---:|
| TF-IDF + Logistic Regression | 83.1% |
| Bidirectional LSTM | 77.5% |
| BM25 Classification | 72.5% |
| LLM Zero-Shot | 53.3% |
| LLM Few-Shot | 51.3% |
| Retrieval-Enhanced Few-Shot | 51.7% |

Traditional models were evaluated on 1,200 test complaints, while LLM results were measured on a stratified subset of 240 complaints.

## Responsible AI

The system incorporates confidence-based human review. Risk prioritization requires further validation, and AI-generated responses must be reviewed by employees before use.

## Author

Anuradha Patil

M.S. in Business Analytics & AI

Stevens Institute of Technology

Academic Project — December 2026
